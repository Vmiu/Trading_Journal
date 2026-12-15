"""Independent control documents and append-only human reconciliation evidence."""

import base64
import hashlib
import json
import re
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .history import encode

router = APIRouter(prefix="/api/migration", tags=["migration"])


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def now():
    return datetime.now(UTC).isoformat()


def initialize(db):
    db.apply_migration(
        "011-independent-reconciliation",
        """
        CREATE TABLE migration_baselines (
            id TEXT PRIMARY KEY, recorded_at TEXT NOT NULL, filename TEXT NOT NULL,
            raw_base64 TEXT NOT NULL, raw_sha256 TEXT NOT NULL,
            canonical_sha256 TEXT NOT NULL, document TEXT NOT NULL
        );
        CREATE TABLE migration_events (
            id TEXT PRIMARY KEY, baseline_id TEXT NOT NULL REFERENCES migration_baselines(id),
            kind TEXT NOT NULL, recorded_at TEXT NOT NULL, payload TEXT NOT NULL
        );
    """,
    )


class Upload(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    raw_base64: str = Field(min_length=1, max_length=6000000)


class Review(BaseModel):
    reviewer: str = Field(min_length=1, max_length=200)
    basis: str = Field(min_length=1, max_length=4000)
    confirmed: bool = False


def event(c, baseline_id, kind, payload):
    identity = str(uuid4())
    c.execute(
        "INSERT INTO migration_events VALUES (?,?,?,?,?)",
        (identity, baseline_id, kind, now(), encode(payload)),
    )
    return identity


def baseline(c, identity):
    row = c.execute(
        "SELECT * FROM migration_baselines WHERE id=?", (identity,)
    ).fetchone()
    if not row:
        raise HTTPException(404, "Independent baseline not found.")
    return dict(row)


def events(c, identity):
    return [
        {**dict(r), "payload": json.loads(r["payload"])}
        for r in c.execute(
            "SELECT * FROM migration_events WHERE baseline_id=? ORDER BY rowid",
            (identity,),
        )
    ]


def fingerprint(c, db, source_inventory=None):
    from .migration_controls import document_inventory

    tables = [
        r[0]
        for r in c.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'migration_%' ORDER BY name"
        )
    ]
    state = {
        t: [dict(r) for r in c.execute(f'SELECT * FROM "{t}" ORDER BY rowid')]
        for t in tables
    }
    state["source_file_integrity"] = (
        source_inventory if source_inventory is not None else document_inventory(c, db)
    )
    # Referenced review raster files are journal evidence too.
    files = []
    root = db.path.parent / "files"
    if root.is_dir() and not root.is_symlink():
        for path in sorted(root.iterdir()):
            try:
                files.append(
                    [
                        path.name,
                        sha(path.read_bytes())
                        if path.is_file() and not path.is_symlink()
                        else "unavailable",
                    ]
                )
            except OSError:
                files.append([path.name, "unreadable"])
    state["review_file_integrity"] = files
    return sha(encode(state).encode())


def latest(history_events, kind):
    return next((e for e in reversed(history_events) if e["kind"] == kind), None)


def stale(payload, current, history_events):
    return (
        payload["fingerprint"] != current
        or payload.get("review_id")
        != (latest(history_events, "review") or {}).get("id")
        or payload.get("evidence_id")
        != (latest(history_events, "evidence") or {}).get("id")
    )


def exact_control(row):
    if (
        row["layer"] in ("counts", "boundary")
        or "quantity" in row["key"]
        or row["key"].endswith("_count")
        or row["key"].endswith(".count")
        or row["key"] == "fact_associations"
    ):
        return True
    if row["layer"] == "money":
        # Only two known monetary values can differ by an explainable amount.
        # Unknown coverage and reliability flags describe different facts.
        try:
            return not all(
                isinstance(value, str) and Decimal(value).is_finite()
                for value in (row["expected"], row["actual"])
            )
        except InvalidOperation:
            return True
    for difference in differences(row["expected"], row["actual"], row["key"]):
        values = (difference["expected"], difference["actual"])
        if any(value is None or type(value) in (bool, int) for value in values):
            return True
        if any(
            isinstance(value, str)
            and value.lower()
            in {"unknown", "unavailable", "available", "suspended", "valid"}
            for value in values
        ):
            return True
    return False


def outstanding(comparison, history_events):
    resolved = {
        e["payload"]["key"]
        for e in history_events
        if e["kind"] == "resolution"
        and e["payload"]["comparison_id"] == comparison["id"]
    }
    blockers = list(comparison["payload"]["blockers"])
    for row in comparison["payload"]["rows"]:
        if row["status"] == "Matched":
            continue
        key = row["layer"] + ":" + row["key"]
        # Reclassify saved resolutions too; a prior waiver cannot change semantic facts.
        exact = exact_control(row)
        if row["status"] != "Different" or exact or key not in resolved:
            blockers.append(
                f"{key}: {row['status']}"
                + (
                    " — exact facts, knownness, reliability or boundary outcome must match"
                    if exact
                    else ""
                )
            )
    return blockers


@router.get("")
def index(request: Request):
    db = request.app.state.db
    with db.connect() as c:
        c.execute("BEGIN")
        current = fingerprint(c, db)
        result = []
        for r in c.execute("SELECT * FROM migration_baselines ORDER BY rowid DESC"):
            row = dict(r)
            row["document"] = json.loads(row["document"])
            row.pop("raw_base64")
            row["events"] = events(c, row["id"])
            for e in row["events"]:
                if e["kind"] in ("comparison", "signoff"):
                    e["stale"] = stale(e["payload"], current, row["events"])
                    if e["kind"] == "comparison":
                        for control in e["payload"]["rows"]:
                            control["requires_correction"] = exact_control(control)
                        e["effective_blockers"] = outstanding(e, row["events"])
                    if e["kind"] == "signoff":
                        e["stale"] = e["stale"] or e["payload"].get(
                            "comparison_id"
                        ) != (latest(row["events"], "comparison") or {}).get("id")
                        accepted = next(
                            (
                                comparison
                                for comparison in row["events"]
                                if comparison["id"] == e["payload"].get("comparison_id")
                            ),
                            None,
                        )
                        e["stale"] = (
                            e["stale"]
                            or accepted is None
                            or bool(outstanding(accepted, row["events"]))
                        )
            result.append(row)
        return {"baselines": result, "fingerprint": current}


@router.post("/baselines")
def upload(record: Upload, request: Request):
    try:
        raw = base64.b64decode(record.raw_base64, validate=True)
        doc = json.loads(raw.decode("utf-8-sig"))
        if (
            doc.get("format") != "independent-controls-v1"
            or not all(
                isinstance(doc.get(k), str) and doc[k].strip()
                for k in ("source", "version", "method")
            )
            or doc.get("precision") != 2
            or not all(
                isinstance(doc.get(k), dict)
                for k in ("counts", "money", "sources", "boundary")
            )
        ):
            raise ValueError
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(
            422,
            "Use independent-controls-v1 with source, version, method, precision 2 and four control objects. See the compatible format instructions.",
        )
    if any(type(v) is not int or v < 0 for v in doc["counts"].values()):
        raise HTTPException(422, "Typed count controls require nonnegative integers.")
    for key, value in doc["money"].items():
        count = key.endswith("_count") or key.endswith(".count")
        flag = key.endswith(".suspended") or key.endswith(".estimated_remaining")
        if (
            (count and (type(value) is not int or value < 0))
            or (flag and type(value) is not bool)
            or (
                not count
                and not flag
                and value is not None
                and (
                    not isinstance(value, str)
                    or not re.fullmatch(r"-?[0-9]{1,40}(\.[0-9]{1,60})?", value)
                )
            )
        ):
            raise HTTPException(
                422,
                "Monetary controls require decimal strings or null; sample counts require integers and reliability flags require booleans.",
            )
    identity = str(uuid4())
    canonical = encode(doc)
    with request.app.state.db.connect() as c:
        c.execute(
            "INSERT INTO migration_baselines VALUES (?,?,?,?,?,?,?)",
            (
                identity,
                now(),
                record.filename,
                record.raw_base64,
                sha(raw),
                sha(canonical.encode()),
                canonical,
            ),
        )
    return {"id": identity}


@router.post("/{identity}/review")
def review(identity: str, record: Review, request: Request):
    if not record.confirmed or not record.reviewer.strip() or not record.basis.strip():
        raise HTTPException(
            422,
            "Explicit personal review attestation, reviewer name and review evidence are required.",
        )
    with request.app.state.db.connect() as c:
        baseline(c, identity)
        return {"id": event(c, identity, "review", record.model_dump())}


def differences(expected, actual, path):
    if encode(expected) == encode(actual):
        return []
    if isinstance(expected, dict) and isinstance(actual, dict):
        result = []
        for key in sorted(expected.keys() | actual.keys()):
            pointer = path + "/" + key.replace("~", "~0").replace("/", "~1")
            if key not in expected or key not in actual:
                result.append(
                    {
                        "path": pointer,
                        "expected": expected.get(key),
                        "actual": actual.get(key),
                        "reason": "Missing expected"
                        if key not in expected
                        else "Missing actual",
                    }
                )
            else:
                result += differences(expected[key], actual[key], pointer)
        return result
    if isinstance(expected, list) and isinstance(actual, list):
        result = []
        for index in range(max(len(expected), len(actual))):
            pointer = path + "/" + str(index)
            if index >= len(expected) or index >= len(actual):
                result.append(
                    {
                        "path": pointer,
                        "expected": expected[index] if index < len(expected) else None,
                        "actual": actual[index] if index < len(actual) else None,
                        "reason": "Missing expected"
                        if index >= len(expected)
                        else "Missing actual",
                    }
                )
            else:
                result += differences(expected[index], actual[index], pointer)
        return result
    return [
        {
            "path": path,
            "expected": expected,
            "actual": actual,
            "reason": "Unknown differs from a known value"
            if expected is None or actual is None
            else "Value or type differs",
        }
    ]


def compare_rows(expected, measured, layer):
    from decimal import ROUND_HALF_UP, Decimal, InvalidOperation, localcontext

    rows = []
    for key in sorted(expected.keys() | measured.keys()):
        present = key in expected and key in measured
        a, e = measured.get(key), expected.get(key)
        equal = encode(a) == encode(e)
        if present and layer == "money" and isinstance(a, str) and isinstance(e, str):
            try:
                # Quantities stay exact; only monetary controls use the declared display precision.
                with localcontext() as ctx:
                    ctx.prec = 120
                    x, y = Decimal(a), Decimal(e)
                    equal = (
                        x == y
                        if "quantity" in key
                        else x.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                        == y.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                    )
            except InvalidOperation:
                equal = False
        status = (
            "Matched"
            if present and equal
            else "Different"
            if present
            else "Missing expected control"
            if key not in expected
            else "Missing actual control"
        )
        rows.append(
            {
                "layer": layer,
                "key": key,
                "expected": e,
                "actual": a,
                "status": status,
                "reason": ""
                if status == "Matched"
                else "Independent expected and measured actual differ"
                if present
                else status,
                "differences": differences(e, a, "/" + key)
                if status != "Matched"
                else [],
            }
        )
    return rows


BOUNDARY_CATEGORIES = (
    "settlement_enrichment",
    "repeat_idempotence",
    "conflict_resolution",
    "distinct_references",
    "date_independence",
    "unknown_ipo",
    "order_assumption",
    "opening_proxy",
    "account_snapshot",
)
PREMERGE_CATEGORIES = BOUNDARY_CATEGORIES[:4]


@router.post("/{identity}/evidence")
def evidence(identity: str, record: Upload, request: Request):
    try:
        raw = base64.b64decode(record.raw_base64, validate=True)
        doc = json.loads(raw.decode("utf-8-sig"))
        if (
            doc.get("format") != "independent-case-results-v1"
            or not all(
                isinstance(doc.get(k), str) and doc[k].strip()
                for k in ("reporter", "basis")
            )
            or not isinstance(doc.get("source_review"), dict)
            or not isinstance(doc.get("cases"), dict)
        ):
            raise ValueError
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(
            422,
            "Use independent-case-results-v1 with reporter, basis, source_review and documented cases.",
        )
    db = request.app.state.db
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        baseline(c, identity)
        return {
            "id": event(
                c,
                identity,
                "evidence",
                {
                    "filename": record.filename,
                    "raw_base64": record.raw_base64,
                    "raw_sha256": sha(raw),
                    "canonical_sha256": sha(encode(doc).encode()),
                    "document": doc,
                    "fingerprint": fingerprint(c, db),
                },
            )
        }


def evidence_controls(doc, measured, evidence_event, current):
    blockers = []
    report = evidence_event["payload"]["document"] if evidence_event else {}
    if evidence_event and evidence_event["payload"]["fingerprint"] != current:
        blockers.append(
            "Independent evidence report is stale for the current journal; supply current documented observations"
        )
    source_review = report.get("source_review", {})
    supplied = source_review.get("source_evidence", [])
    if not isinstance(supplied, list):
        supplied = []
    source_docs = [d for d in measured["documents"] if d["role"] != "master"]
    if (
        not source_docs
        or not isinstance(source_review.get("basis"), str)
        or not source_review["basis"].strip()
    ):
        blockers.append("Missing independent source review")
    for d in measured["documents"]:
        if d["current_status"] != "available":
            blockers.append(
                "Source evidence unavailable or integrity failed: " + d["source_key"]
            )
        if d["role"] != "master" and not any(
            isinstance(e, dict)
            and e.get("source_key") == d["source_key"]
            and e.get("sha256") == d["sha256"]
            and isinstance(e.get("locator"), str)
            and e["locator"].strip()
            for e in supplied
        ):
            blockers.append(
                "Missing independent original-source evidence: " + d["source_key"]
            )
    if any(
        not any(not key.startswith("master-context:") for key in r["source_keys"])
        for r in measured["sources"]["fact_associations"]
    ):
        blockers.append("Source associations are missing for retained observations")
    expected, observed = {}, {}
    categories = set()
    for key, case in doc["boundary"].items():
        if (
            not isinstance(case, dict)
            or case.get("category") not in BOUNDARY_CATEGORIES
            or "expected" not in case
        ):
            blockers.append("Invalid independent boundary control: " + key)
            continue
        category = case["category"]
        categories.add(category)
        expected[key] = case["expected"]
        observed_case = report.get("cases", {}).get(key, {})
        hashes = (
            observed_case.get("input_sha256", [])
            if isinstance(observed_case, dict)
            else []
        )
        valid_hashes = (
            isinstance(hashes, list)
            and len(hashes) >= (2 if category == "settlement_enrichment" else 1)
            and (
                category != "settlement_enrichment"
                or len(set(str(v) for v in hashes)) >= 2
            )
            and all(
                isinstance(h, str) and re.fullmatch(r"[a-f0-9]{64}", h) for h in hashes
            )
        )
        if (
            not isinstance(observed_case, dict)
            or "observed" not in observed_case
            or not all(
                isinstance(observed_case.get(k), str) and observed_case[k].strip()
                for k in ("evidence", "execution_context")
            )
            or not valid_hashes
            or (
                category in PREMERGE_CATEGORIES
                and observed_case.get("premerge") is not True
            )
        ):
            blockers.append("Independent PREMERGE boundary evidence pending: " + key)
        else:
            observed[key] = observed_case["observed"]
    for category in BOUNDARY_CATEGORIES:
        if category not in categories:
            blockers.append(
                "Independent PREMERGE boundary control pending: " + category
            )
    return compare_rows(expected, observed, "boundary"), blockers


@router.post("/{identity}/compare")
def compare(identity: str, request: Request):
    from .migration_controls import actual

    db = request.app.state.db
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        b = baseline(c, identity)
        doc = json.loads(b["document"])
        history_events = events(c, identity)
        review_id = (latest(history_events, "review") or {}).get("id")
        evidence_event = latest(history_events, "evidence")
        measured = actual(c, db)
        # Bind exactly the source-integrity observations displayed in this comparison.
        current = fingerprint(c, db, measured["documents"])
        rows = [
            r
            for layer in ("counts", "money", "sources")
            for r in compare_rows(doc[layer], measured[layer], layer)
        ]
        boundary_rows, blockers = evidence_controls(
            doc, measured, evidence_event, current
        )
        rows += boundary_rows
        if not review_id:
            blockers.insert(
                0, "Independent baseline requires explicit human review and freeze"
            )
        if any(
            lot["suspended"]
            or not lot["quantity_conserved"]
            or lot["cost_conserved"] is False
            for lot in measured["conservation"]
        ):
            blockers.append(
                "Underlying quantity or cost conservation is failed or suspended"
            )
        if any(k.endswith(".suspended") and v for k, v in measured["money"].items()):
            blockers.append("Suspended security history requires reconciliation")
        return {
            "id": event(
                c,
                identity,
                "comparison",
                {
                    "fingerprint": current,
                    "review_id": review_id,
                    "evidence_id": evidence_event["id"] if evidence_event else None,
                    "baseline_raw_sha256": b["raw_sha256"],
                    "baseline_canonical_sha256": b["canonical_sha256"],
                    "blockers": blockers,
                    "rows": rows,
                    "audit": measured,
                },
            )
        }


class Resolution(BaseModel):
    comparison_id: str
    key: str
    reason: str = Field(min_length=1, max_length=4000)
    evidence: str = Field(min_length=1, max_length=4000)
    reviewer: str = Field(min_length=1, max_length=200)
    confirmed: bool = False


@router.post("/{identity}/resolve")
def resolve(identity: str, record: Resolution, request: Request):
    db = request.app.state.db
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        baseline(c, identity)
        ev = events(c, identity)
        comparison = latest(ev, "comparison")
        if (
            not comparison
            or comparison["id"] != record.comparison_id
            or stale(comparison["payload"], fingerprint(c, db), ev)
        ):
            raise HTTPException(
                409, "Comparison is stale. Compare the current journal again."
            )
        row = next(
            (
                r
                for r in comparison["payload"]["rows"]
                if r["layer"] + ":" + r["key"] == record.key
            ),
            None,
        )
        if not row or row["status"] != "Different" or exact_control(row):
            raise HTTPException(
                422,
                "Missing controls/evidence, exact counts/quantities/source associations, knownness/reliability differences and failed boundary outcomes require correction and a new independently reviewed baseline or journal correction.",
            )
        if not record.confirmed or not all(
            v.strip() for v in (record.reason, record.evidence, record.reviewer)
        ):
            raise HTTPException(
                422,
                "Explicit user confirmation, reviewer, reason and supporting evidence are required.",
            )
        return {"id": event(c, identity, "resolution", record.model_dump())}


class Signoff(BaseModel):
    comparison_id: str
    reviewer: str = Field(min_length=1, max_length=200)
    confirmed: bool = False


@router.post("/{identity}/signoff")
def signoff(identity: str, record: Signoff, request: Request):
    db = request.app.state.db
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        baseline(c, identity)
        ev = events(c, identity)
        comparison = latest(ev, "comparison")
        current = fingerprint(c, db)
        if (
            not comparison
            or comparison["id"] != record.comparison_id
            or stale(comparison["payload"], current, ev)
        ):
            raise HTTPException(
                409, "Comparison is stale. Compare the current journal again."
            )
        if outstanding(comparison, ev):
            raise HTTPException(
                409,
                "Signoff blocked: missing review, unexplained differences, exact facts or knownness/reliability mismatch, or incomplete source/boundary evidence.",
            )
        if not record.confirmed or not record.reviewer.strip():
            raise HTTPException(
                422, "Explicit final user confirmation and reviewer name are required."
            )
        return {
            "id": event(
                c,
                identity,
                "signoff",
                {
                    **record.model_dump(),
                    "fingerprint": current,
                    "review_id": comparison["payload"]["review_id"],
                    "evidence_id": comparison["payload"]["evidence_id"],
                    "comparison_payload_sha256": sha(
                        encode(comparison["payload"]).encode()
                    ),
                    "resolutions": [
                        e
                        for e in ev
                        if e["kind"] == "resolution"
                        and e["payload"]["comparison_id"] == comparison["id"]
                    ],
                },
            )
        }


@router.get("/{identity}/original")
def original(identity: str, request: Request):
    with request.app.state.db.connect() as c:
        b = baseline(c, identity)
        raw = base64.b64decode(b["raw_base64"])
        if sha(raw) != b["raw_sha256"]:
            raise HTTPException(409, "Original independent baseline integrity failed.")
        return Response(
            raw,
            media_type="application/json",
            headers={
                "Content-Disposition": f'attachment; filename="independent-baseline-{identity}.json"'
            },
        )


@router.get("/{identity}/evidence/{event_id}/original")
def original_evidence(identity: str, event_id: str, request: Request):
    with request.app.state.db.connect() as c:
        baseline(c, identity)
        e = next(
            (
                e
                for e in events(c, identity)
                if e["id"] == event_id and e["kind"] == "evidence"
            ),
            None,
        )
        if not e:
            raise HTTPException(404, "Independent evidence report not found.")
        raw = base64.b64decode(e["payload"]["raw_base64"])
        if sha(raw) != e["payload"]["raw_sha256"]:
            raise HTTPException(409, "Independent evidence integrity failed.")
        return Response(
            raw,
            media_type="application/json",
            headers={
                "Content-Disposition": f'attachment; filename="independent-evidence-{event_id}.json"'
            },
        )

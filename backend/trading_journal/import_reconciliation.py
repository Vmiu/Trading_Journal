"""Append observations while reconciling stable facts through their shared writers."""

import json
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException

from . import history, income_charges, snapshots


def equivalent(a, b):
    # Decimal lexemes are evidence, not economic differences. Never equate null and 0.
    if a is None or b is None or isinstance(a, bool) or isinstance(b, bool):
        return a == b and type(a) is type(b)
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(equivalent(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(equivalent(x, y) for x, y in zip(a, b))
    try:
        return Decimal(str(a)) == Decimal(str(b))
    except InvalidOperation:
        return a == b


def fingerprint(c):
    # Include all persisted feature inputs, including reviews and later additive features.
    tables = [
        r[0]
        for r in c.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
    ]
    return history.encode(
        {
            t: [dict(r) for r in c.execute(f'SELECT * FROM "{t}" ORDER BY rowid')]
            for t in tables
        }
    )


def current(c, kind, fact_id):
    if kind in ("EXECUTION", "IPO", "OPENING_POSITION"):
        fact = next(
            (
                f
                for f in history.fact_records(c, None)
                if f["kind"] == kind and f["id"] == fact_id
            ),
            None,
        )
        if not fact:
            raise HTTPException(404, "Stable fact not found.")
        return fact
    if kind == "INCOME_CHARGE":
        row = income_charges.find_record(c, fact_id)
        payload = json.loads(row["payload"])
        return {
            "id": fact_id,
            "revision": row["revision"],
            "deleted_at": row["deleted_at"],
            "record": {
                k: payload.get(k) for k in income_charges.RecordInput.model_fields
            },
        }
    row = c.execute(
        "SELECT * FROM snapshot_revisions WHERE snapshot_id=? ORDER BY revision DESC LIMIT 1",
        (fact_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Snapshot not found.")
    return {
        "id": fact_id,
        "revision": row["revision"],
        "deleted_at": None,
        "record": json.loads(row["payload"]),
    }


def revisions(c, kind, fact_id):
    if kind == "OPENING_POSITION":
        from .opening_positions import OpeningInput

        fact = current(c, kind, fact_id)["record"]
        return [
            {
                "revision": i + 1,
                "record": {
                    k: fact["symbol"] if k == "symbol" else row[k]
                    for k in OpeningInput.model_fields
                },
                "basis": row["reason"],
                "recorded_at": row["recorded_at"],
                "action": row["action"],
            }
            for i, row in enumerate(
                c.execute(
                    "SELECT * FROM opening_position_revisions WHERE opening_position_id=? ORDER BY rowid",
                    (fact_id,),
                )
            )
        ]
    if kind in ("STATEMENT", "ACCOUNT"):
        rows = c.execute(
            "SELECT * FROM snapshot_revisions WHERE snapshot_id=? ORDER BY revision",
            (fact_id,),
        ).fetchall()
    else:
        table = {
            "EXECUTION": "execution_revisions",
            "IPO": "ipo_revisions",
            "INCOME_CHARGE": "income_charge_revisions",
        }[kind]
        rows = c.execute(
            f"SELECT * FROM {table} WHERE record_id=? ORDER BY revision", (fact_id,)
        ).fetchall()
    return [{**dict(r), "record": json.loads(r["payload"])} for r in rows]


def protected_fields(c, kind, fact_id):
    prior = None
    protected = set()
    automated = {
        r[0]
        for r in c.execute(
            "SELECT revision FROM import_applied_revisions WHERE fact_kind=? AND fact_id=?",
            (kind, fact_id),
        )
    }
    for revision in revisions(c, kind, fact_id):
        value = revision["record"]
        # Attribution is persisted independently; free-text user evidence is never authority.
        if revision["revision"] not in automated:
            protected.update(
                k
                for k in value
                if value[k] is None
                or (prior is not None and not equivalent(value[k], prior.get(k)))
            )
        prior = value
    return protected


def update(c, kind, fact_id, value, revision, basis):
    if kind in ("EXECUTION", "IPO", "OPENING_POSITION"):
        history.apply_fact_change(
            c,
            history.Change(
                kind=kind,
                id=fact_id,
                action="corrected",
                expected_revision=revision,
                record=value,
                basis=basis,
            ),
        )
    elif kind == "INCOME_CHARGE":
        income_charges.update_connection(
            c,
            fact_id,
            income_charges.ChangeInput(
                expected_revision=revision,
                record=income_charges.RecordInput.model_validate(value),
                basis=basis,
            ),
        )
    else:
        model, record = (
            (snapshots.Statement, snapshots.StatementRecord)
            if kind == "STATEMENT"
            else (snapshots.Account, snapshots.AccountRecord)
        )
        snapshots.save_connection(
            c,
            "statement" if kind == "STATEMENT" else "account",
            record(
                fact=model.model_validate(value), base_revision=revision, basis=basis
            ),
            fact_id,
        )


class Reconciler:
    def __init__(self, c, record, master_hash, categories):
        self.c, self.record, self.master_hash = c, record, master_hash
        self.categories = categories
        self.observations = [
            dict(r)
            for r in c.execute(
                "SELECT r.*, b.master_sha256 FROM import_rows r JOIN import_batches b ON b.id=r.batch_id ORDER BY r.rowid"
            )
        ]
        imported = {r["fact_id"] for r in self.observations}
        # A journal may already contain manually recorded references. Reuse their
        # stable facts as candidates without inventing an original statement row.
        for fact in history.fact_records(c, None):
            if fact["id"] in imported or fact["kind"] not in ("EXECUTION", "IPO"):
                continue
            value = fact["record"]
            raw = {
                "security_id": value["symbol"]["code"],
                "currency": value["symbol"]["currency"],
                "side": value.get("side", "IPO"),
                "trade_date": value.get("trade_date", value.get("event_date")),
                "quantity": value["quantity"],
                "unit_price": value.get("price"),
                "settlement_amount": value.get(
                    "net_settlement", value.get("total_cost")
                ),
                "reference": value["reference"],
                "candidate_basis": "Current saved fact; retained versions provide original entry evidence",
            }
            self.observations.append(
                {
                    "section": "trades",
                    "ordinal": -1,
                    "master_sha256": None,
                    "raw": history.encode(raw),
                    "fact_kind": fact["kind"],
                    "fact_id": fact["id"],
                }
            )
        for row in c.execute("SELECT * FROM income_charge_records"):
            if row["id"] in imported:
                continue
            value = json.loads(row["payload"])
            self.observations.append(
                {
                    "section": "income_and_charges",
                    "ordinal": -1,
                    "master_sha256": None,
                    "raw": history.encode(
                        {
                            **value,
                            "date": value.get("event_date"),
                            "candidate_basis": "Current saved fact; retained versions provide original entry evidence",
                        }
                    ),
                    "fact_kind": "INCOME_CHARGE",
                    "fact_id": row["id"],
                }
            )
        self.outcomes = {}

    def save(self, section, ordinal, raw, kind, value, create):
        location = f"/{section}/{ordinal}"
        value = dict(value)
        exact = [
            r
            for r in self.observations
            if r["section"] == section
            and r["ordinal"] == ordinal
            and r["master_sha256"] == self.master_hash
        ]
        matches = exact
        suspected = False
        if not matches:
            matches = []
            for r in self.observations:
                if r["section"] != section or (
                    r["fact_kind"] != kind and section != "trades"
                ):
                    continue
                old = json.loads(r["raw"])
                match = False
                if section in ("trades", "income_and_charges") and raw.get("reference"):
                    match = old.get("reference") == raw["reference"] and old.get(
                        "currency"
                    ) == raw.get("currency")
                elif section == "statements":
                    match = old.get("month") == raw.get("month")
                elif section == "account_snapshots":
                    match = old.get("as_of_date") == raw.get("as_of_date")
                elif section == "opening_positions":
                    match = equivalent(old, raw)
                elif section in ("trades", "income_and_charges") and not raw.get(
                    "reference"
                ):
                    fields = (
                        ("security_id", "currency", "side", "trade_date")
                        if section == "trades"
                        else ("date", "category", "currency")
                    )
                    match = all(
                        equivalent(
                            self.categories.get(old.get(k), old.get(k))
                            if section == "income_and_charges" and k == "category"
                            else old.get(k),
                            self.categories.get(raw.get(k), raw.get(k))
                            if section == "income_and_charges" and k == "category"
                            else raw.get(k),
                        )
                        for k in fields
                    )
                    suspected = suspected or match
                if match:
                    matches.append(r)
        targets = {r["fact_id"]: r for r in matches}
        resolution = self.record.resolutions.get(location, {})
        target = resolution.get("target")
        selected_id = (
            next(
                (
                    fid
                    for fid, r in targets.items()
                    if target in (fid, r.get("target_key"))
                ),
                None,
            )
            if target
            else None
        )
        if target and not selected_id:
            raise HTTPException(422, "Choose a currently displayed candidate fact.")
        selected = (
            targets.get(selected_id) if target else next(iter(targets.values()), None)
        )
        state = "Added"
        differences = []
        proposed = value
        saved = None
        before = None
        needs_choice = bool(targets) and (suspected or len(targets) > 1)
        if selected:
            before = current(self.c, selected["fact_kind"], selected["fact_id"])
            prior = before["record"]
            proposed = dict(prior)
            protected = protected_fields(
                self.c, selected["fact_kind"], selected["fact_id"]
            )
            if kind != selected["fact_kind"]:
                differences.append(
                    {
                        "field": "fact kind",
                        "current": selected["fact_kind"],
                        "incoming": kind,
                    }
                )
            for k, v in value.items():
                # Report periods and per-source descriptions are observations, not corrections.
                if k in ("report_period", "source", "description", "notes", "sources"):
                    continue
                if k == "symbol":
                    if any(
                        v.get(f) != prior.get(k, {}).get(f)
                        for f in ("code", "market", "currency")
                    ):
                        differences.append(
                            {"field": k, "current": prior.get(k), "incoming": v}
                        )
                        proposed[k] = v
                    continue
                if equivalent(v, prior.get(k)):
                    continue
                if v is None and k not in protected:
                    continue  # Earlier incomplete observations cannot erase a later known value.
                differences.append(
                    {
                        "field": k,
                        "current": prior.get(k),
                        "incoming": v,
                        "protected": k in protected,
                    }
                )
                proposed[k] = v
            conflict = (
                before["deleted_at"] is not None
                or kind != selected["fact_kind"]
                or any(
                    d.get("protected") or d["current"] is not None for d in differences
                )
            )
            state = (
                "Suspected duplicate"
                if suspected
                else "Conflict"
                if conflict or len(targets) > 1
                else "Enriched"
                if differences
                else "Duplicate"
            )
            needs_choice = needs_choice or conflict
            choice = resolution.get("choice")
            basis = resolution.get("basis", "").strip()
            if needs_choice and choice and not basis:
                raise HTTPException(422, "Record a basis for every import decision.")
            if needs_choice and choice not in ("keep", "incoming", "add"):
                choice = None
            if choice == "incoming" and (
                kind != selected["fact_kind"] or before["deleted_at"]
            ):
                raise HTTPException(
                    422,
                    "Deleted facts or different fact kinds must be kept or imported separately; use History for recovery.",
                )
            if choice == "add" and not suspected:
                raise HTTPException(
                    422,
                    "A shared reference cannot create a second fact; choose current or incoming.",
                )
            if len(targets) > 1 and not target and choice != "add":
                choice = None
            if choice == "add":
                saved = create()
                self.mark(kind, saved["id"], 1)
            else:
                saved = {"id": selected["fact_id"], "revision": before["revision"]}
                if differences and (not needs_choice or choice == "incoming"):
                    update(
                        self.c,
                        kind,
                        saved["id"],
                        proposed,
                        before["revision"],
                        "Structured import "
                        + (
                            "resolution; " + basis
                            if needs_choice
                            else "enrichment; " + self.record.mapping_evidence
                        ),
                    )
                    saved["revision"] += 1
                    self.mark(kind, saved["id"], saved["revision"])
            unresolved = needs_choice and (
                choice is None or (len(targets) > 1 and not target and choice != "add")
            )
        else:
            saved = create()
            self.mark(kind, saved["id"], 1)
            unresolved = False
        outcome = {
            "fact_kind": kind
            if not selected or choice == "add"
            else selected["fact_kind"],
            "outcome": state,
            "differences": differences,
            "current": before,
            "incoming": value,
            "resolution": resolution,
            "unresolved": unresolved,
            "candidates": [
                {
                    "id": r["fact_id"],
                    "target": r.get("target_key", r["fact_id"]),
                    "kind": r["fact_kind"],
                    "source": json.loads(r["raw"]),
                }
                for r in targets.values()
            ],
        }
        self.outcomes[location] = outcome
        # Distinct no-reference rows within a source remain separate unless explicitly reviewed.
        self.observations.append(
            {
                "section": section,
                "ordinal": ordinal,
                "master_sha256": self.master_hash,
                "raw": history.encode(raw),
                "fact_id": saved["id"],
                "fact_kind": outcome["fact_kind"],
                "target_key": f"observation:{location}"
                if not selected or choice == "add"
                else selected.get("target_key", selected["fact_id"]),
            }
        )
        return saved

    def mark(self, kind, fact_id, revision):
        self.c.execute(
            "INSERT OR IGNORE INTO import_applied_revisions VALUES (?,?,?)",
            (kind, fact_id, revision),
        )

    def annotate(self, row):
        row.update(
            self.outcomes.get(
                f"/{row['section']}/{row['ordinal']}",
                {
                    "outcome": "Duplicate",
                    "differences": [],
                    "unresolved": False,
                    "resolution": {},
                },
            )
        )


def report(rows):
    result = {
        k: sum(r.get("outcome") == k for r in rows if r["section"] != "positions")
        for k in ("Added", "Duplicate", "Enriched", "Conflict", "Suspected duplicate")
    }
    result["Missing fields"] = sum(len(r["gaps"]) for r in rows)
    return result

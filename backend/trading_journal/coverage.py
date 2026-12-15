"""Immutable local coverage snapshots. No provider I/O or accounting mutations."""

import hashlib
import json
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import candles, executions, history, market
from .market_policy import validate_public_evidence
from .storage import Database

router = APIRouter(prefix="/api/market/coverage", tags=["coverage"])


def initialize(db: Database):
    db.apply_migration(
        "021-market-coverage",
        """
        CREATE TABLE coverage_reports (
            id TEXT PRIMARY KEY, recorded_at TEXT NOT NULL, payload_json TEXT NOT NULL
        );
        CREATE TABLE coverage_decisions (
            id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES coverage_reports(id),
            symbol_id TEXT NOT NULL REFERENCES symbols(id), gap_key TEXT NOT NULL,
            decision TEXT NOT NULL, explanation TEXT NOT NULL, recorded_at TEXT NOT NULL
        );
        CREATE TABLE coverage_evidence (
            id TEXT PRIMARY KEY, verification_id TEXT NOT NULL REFERENCES quote_verifications(id),
            recorded_at TEXT NOT NULL, payload_json TEXT NOT NULL
        );
        """,
    )


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def one(c, sql, args):
    row = c.execute(sql, args).fetchone()
    return dict(row) if row else None


def item_report(c, symbol, position, historical, instant, configured):
    sid = symbol["id"]
    v = market.verification(c, symbol)
    valid = v and v["status"] == "verified"
    listing = candles.listing(c, v)
    evidence = (
        one(
            c,
            "SELECT * FROM coverage_evidence WHERE verification_id=? ORDER BY rowid DESC LIMIT 1",
            (v["id"],),
        )
        if valid
        else None
    )
    if evidence:
        payload = json.loads(evidence.pop("payload_json"))
        evidence.update(payload)
    start = max(candles.START, listing["listing_date"]) if listing else candles.START
    expected, reason = {}, candles.eligibility(v)
    if not reason:
        try:
            expected = candles.schedule(v, instant, start)
        except market.MarketError as error:
            reason = str(error)
    fetch = (
        one(
            c,
            "SELECT * FROM candle_fetches WHERE verification_id=? ORDER BY rowid DESC LIMIT 1",
            (v["id"],),
        )
        if valid
        else None
    )
    bars = (
        [
            dict(r)
            for r in c.execute(
                "SELECT * FROM daily_candles WHERE fetch_id=? ORDER BY trade_date",
                (fetch["id"],),
            )
        ]
        if fetch
        else []
    )
    usable = {
        b["trade_date"]: b
        for b in bars
        if not b["quality_warning"] and b["trade_date"] in expected
    }
    problems = (
        {i["date"]: i["reason"] for i in json.loads(fetch["issues_json"]) if i["date"]}
        if fetch
        else {}
    )
    problems.update(
        {b["trade_date"]: b["quality_warning"] for b in bars if b["quality_warning"]}
    )
    observation = one(
        c,
        """SELECT p.*,q.verification_id,q.calendar_id,q.calendar_version,q.regular_close_at,q.session_scope,q.source_url,q.response_sha256
        FROM price_observations p JOIN quote_provenance q ON q.observation_id=p.id
        WHERE p.symbol_id=? ORDER BY p.rowid DESC LIMIT 1""",
        (sid,),
    )
    matching = (
        observation
        if valid and observation and observation["verification_id"] == v["id"]
        else None
    )
    fresh = market.freshness(v, matching, instant)
    attempts = {
        purpose: one(
            c,
            "SELECT * FROM quote_refresh_attempts WHERE symbol_id=? AND purpose=? ORDER BY rowid DESC LIMIT 1",
            (sid, purpose),
        )
        for purpose in ("close", "candles")
    }
    gaps = []

    def gap(key, text, first=None, last=None):
        gaps.append({"key": key, "reason": text, "start": first, "end": last})

    if reason:
        gap("identity-calendar-listing", reason, start)
    if position and position["quantity"] is None:
        gap(
            "quantity",
            "Current quantity unresolved; security remains in the coverage universe",
        )
    if not evidence:
        gap(
            "category-source",
            "Category unknown; source terms, entitlement and raw price basis unverified",
        )
    if not configured:
        gap(
            "configuration", "Provider unconfigured; no request sent by local reporting"
        )
    if position and fresh["status"] != "Current":
        gap(
            "close",
            f"{fresh['status']}: {fresh['reason']}",
            fresh["expected_session"],
            fresh["expected_session"],
        )
    if (
        position
        and matching
        and matching["calendar_version"] != market.CALENDAR_VERSION
    ):
        gap("close-calendar", "Retained close uses a different calendar revision")
    if historical and not reason:
        if not expected:
            gap(
                "history-range",
                "No completed required sessions; history not evaluated",
                start,
            )
        for day in expected:
            if day not in usable:
                gap(
                    "history:" + day,
                    problems.get(day, "Missing provider row"),
                    day,
                    day,
                )
        if fetch and fetch["calendar_version"] != market.CALENDAR_VERSION:
            gap(
                "history-calendar",
                "Retained retrieval uses a different calendar revision",
                start,
                max(expected) if expected else None,
            )
    for purpose, attempt in attempts.items():
        required = historical if purpose == "candles" else bool(position)
        if (
            required
            and attempt
            and (
                attempt["status"] != "success"
                or not valid
                or attempt["verification_id"] != v["id"]
            )
        ):
            gap(
                "attempt:" + purpose,
                f"Latest {purpose} attempt {attempt['status']}: {attempt['reason']}",
            )
    for g in gaps:
        g["evidence_hash"] = digest(
            {
                "gap": g,
                "verification": v,
                "listing": listing,
                "evidence": evidence,
                "fetch": fetch,
                "observation": observation,
                "attempts": attempts,
                "calendar": market.CALENDAR_VERSION,
            }
        )
    return {
        "symbol": symbol,
        "position": position,
        "historical": historical,
        "verification": v,
        "listing": listing,
        "evidence": evidence,
        "start": start,
        "expected_sessions": list(expected),
        "end": max(expected) if expected else None,
        "usable_dates": sorted(usable),
        "fetch": fetch,
        "observation": observation,
        "freshness": fresh,
        "attempts": attempts,
        "gaps": gaps,
        "status": "Pending gaps" if gaps else "Retained evidence complete",
        "calendar_version": market.CALENDAR_VERSION,
    }


def build(c, instant, configured):
    holdings = {}
    for currency in ("HKD", "USD"):
        for position in executions.project(c, currency)["positions"]:
            holdings[position["id"]] = position
    facts = [
        dict(r)
        for r in c.execute(
            "SELECT * FROM executions WHERE deleted_at IS NULL ORDER BY id"
        )
    ]
    active_facts = [history.ordered_facts(c, currency) for currency in ("HKD", "USD")]
    historical = {r["symbol_id"] for r in facts}
    items = []
    for sid in holdings.keys() | historical:
        symbol = dict(c.execute("SELECT * FROM symbols WHERE id=?", (sid,)).fetchone())
        items.append(
            item_report(
                c, symbol, holdings.get(sid), sid in historical, instant, configured
            )
        )
    items.sort(
        key=lambda i: (i["symbol"]["currency"], i["symbol"]["code"], i["symbol"]["id"])
    )
    revisions = {
        "journal facts or universe": digest(
            [active_facts, [(i["symbol"], i["position"]) for i in items]]
        ),
        "mapping, listing or source evidence": digest(
            [(i["verification"], i["listing"], i["evidence"]) for i in items]
        ),
        "retained prices or latest attempts": digest(
            [(i["fetch"], i["observation"], i["attempts"]) for i in items]
        ),
        "required market sessions or calendar": digest(
            [
                market.CALENDAR_VERSION,
                [
                    (i["expected_sessions"], i["freshness"]["expected_session"])
                    for i in items
                ],
            ]
        ),
        "provider configuration": digest(configured),
    }
    return {
        "recorded_at": instant.isoformat(),
        "items": items,
        "configured": configured,
        "revisions": revisions,
        "status": "Not evaluated"
        if not items
        else "Pending gaps"
        if any(i["gaps"] for i in items)
        else "Retained evidence complete",
        "context": "Local retained evidence only; actual full-universe provider acceptance pending",
        "fingerprint": digest(revisions),
    }


def response(request, selected=None):
    with request.app.state.db.connect() as c:
        c.execute("BEGIN")
        current = build(
            c, market.now(request), bool(request.app.state.market_provider.key)
        )
        reports = [
            dict(r)
            for r in c.execute(
                "SELECT id,recorded_at FROM coverage_reports ORDER BY rowid DESC"
            )
        ]
        report, decisions, stale = None, [], []
        if selected:
            row = c.execute(
                "SELECT * FROM coverage_reports WHERE id=?", (selected,)
            ).fetchone()
            if not row:
                raise HTTPException(404, "Dated report not found.")
            report = {"id": row["id"], **json.loads(row["payload_json"])}
            stale = [
                key
                for key, value in current["revisions"].items()
                if value != report["revisions"].get(key)
            ]
            decisions = [
                dict(r)
                for r in c.execute(
                    "SELECT * FROM coverage_decisions WHERE report_id=? ORDER BY rowid",
                    (selected,),
                )
            ]
        return {
            "current": current,
            "reports": reports,
            "report": report,
            "decisions": decisions,
            "stale": stale,
        }


@router.get("")
def get_coverage(request: Request, report_id: str | None = None):
    return response(request, report_id)


@router.post("/reports")
def save_report(request: Request):
    with request.app.state.db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        report = build(
            c, market.now(request), bool(request.app.state.market_provider.key)
        )
        identifier = str(uuid4())
        c.execute(
            "INSERT INTO coverage_reports VALUES (?,?,?)",
            (identifier, report["recorded_at"], json.dumps(report)),
        )
    return response(request, identifier)


class Evidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: Literal[
        "ordinary_equity", "ordinary_etf", "leveraged_etf", "inverse_etf", "other"
    ]
    category_url: str = Field(min_length=10, max_length=2000)
    source_url: str = Field(min_length=10, max_length=2000)
    evidence: str = Field(min_length=10, max_length=4000)
    raw_verified: bool


def safe_text(request, values):
    validate_public_evidence(
        request.app.state.market_provider.key,
        values,
        "Remove credentials; use public evidence only.",
    )


@router.post("/evidence/{symbol_id}")
def save_evidence(symbol_id: str, payload: Evidence, request: Request):
    safe_text(request, [payload.category_url, payload.source_url, payload.evidence])
    for value in (payload.category_url, payload.source_url):
        try:
            url = urlsplit(value)
        except ValueError:
            raise HTTPException(422, "Use a valid public source URL.") from None
        if (
            url.scheme not in {"https", "http"}
            or not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
        ):
            raise HTTPException(
                422,
                "Use a public HTTP source URL without credentials, query or fragment.",
            )
    if not payload.raw_verified or len(payload.evidence.strip()) < 10:
        raise HTTPException(
            422,
            "Verify source terms, entitlement, raw OHLC and regular close basis first.",
        )
    with request.app.state.db.connect() as c:
        _, v = candles.symbol_and_verification(c, symbol_id)
        if not v or v["status"] != "verified":
            raise HTTPException(
                422,
                "Verify the exact security mapping before recording source evidence.",
            )
        c.execute(
            "INSERT INTO coverage_evidence VALUES (?,?,?,?)",
            (
                str(uuid4()),
                v["id"],
                market.now(request).isoformat(),
                payload.model_dump_json(),
            ),
        )
    return response(request)


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol_id: str
    gap_key: str
    decision: Literal[
        "pending", "confirmed_limitation", "accepted_exception", "remedied"
    ]
    explanation: str = Field(min_length=10, max_length=4000)


@router.post("/reports/{report_id}/decisions")
def save_decision(report_id: str, payload: Decision, request: Request):
    safe_text(request, [payload.explanation])
    if len(payload.explanation.strip()) < 10:
        raise HTTPException(
            422, "Explain the exact gap decision in at least ten characters."
        )
    with request.app.state.db.connect() as c:
        row = c.execute(
            "SELECT * FROM coverage_reports WHERE id=?", (report_id,)
        ).fetchone()
        report = json.loads(row["payload_json"]) if row else None
        if not report or not any(
            i["symbol"]["id"] == payload.symbol_id
            and any(g["key"] == payload.gap_key for g in i["gaps"])
            for i in report["items"]
        ):
            raise HTTPException(422, "Choose an exact gap in this dated report.")
        c.execute(
            "INSERT INTO coverage_decisions VALUES (?,?,?,?,?,?,?)",
            (
                str(uuid4()),
                report_id,
                payload.symbol_id,
                payload.gap_key,
                payload.decision,
                payload.explanation.strip(),
                market.now(request).isoformat(),
            ),
        )
    return response(request, report_id)

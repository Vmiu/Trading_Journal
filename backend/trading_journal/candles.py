"""Append-only raw daily history; dates and source facts never alter accounting."""

import json
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import market
from .market_policy import RefreshAttempt, validate_public_evidence
from .storage import Database

router = APIRouter(prefix="/api/market/candles", tags=["daily history"])
START = "2025-03-01"


def initialize(db: Database):
    db.apply_migration(
        "020-daily-candles",
        """
        ALTER TABLE quote_refresh_attempts ADD COLUMN purpose TEXT NOT NULL DEFAULT 'close';
        CREATE TABLE candle_listing_evidence (
            id TEXT PRIMARY KEY, verification_id TEXT NOT NULL REFERENCES quote_verifications(id),
            listing_date TEXT NOT NULL, evidence TEXT NOT NULL, recorded_at TEXT NOT NULL
        );
        CREATE TABLE candle_fetches (
            id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL REFERENCES quote_refresh_attempts(id),
            verification_id TEXT NOT NULL REFERENCES quote_verifications(id),
            listing_evidence_id TEXT REFERENCES candle_listing_evidence(id),
            start_date TEXT NOT NULL, end_date TEXT NOT NULL, retrieved_at TEXT NOT NULL,
            calendar_id TEXT NOT NULL, calendar_version TEXT NOT NULL,
            source_url TEXT NOT NULL, response_sha256 TEXT NOT NULL, issues_json TEXT NOT NULL
        );
        CREATE TABLE daily_candles (
            id TEXT PRIMARY KEY, fetch_id TEXT NOT NULL REFERENCES candle_fetches(id),
            trade_date TEXT NOT NULL, open TEXT NOT NULL, high TEXT NOT NULL,
            low TEXT NOT NULL, close TEXT NOT NULL, adjusted_close TEXT,
            regular_close_at TEXT NOT NULL, source_record_json TEXT NOT NULL,
            quality_warning TEXT NOT NULL, UNIQUE(fetch_id,trade_date)
        );
        """,
    )


def symbol_and_verification(c, symbol_id):
    symbol = c.execute("SELECT * FROM symbols WHERE id=?", (symbol_id,)).fetchone()
    if not symbol:
        raise HTTPException(404, "Security not found.")
    return symbol, market.verification(c, symbol)


def listing(c, v):
    row = (
        c.execute(
            "SELECT * FROM candle_listing_evidence WHERE verification_id=? ORDER BY rowid DESC LIMIT 1",
            (v["id"],),
        ).fetchone()
        if v
        else None
    )
    return dict(row) if row else None


def schedule(v, instant, start):
    # Do not silently extrapolate the explicitly checked 19 calendar horizon.
    market.sessions(v["calendar_id"], instant)
    result = {}
    for day, row in (
        market.calendar(v["calendar_id"])
        .schedule.loc[start : instant.date().isoformat()]
        .iterrows()
    ):
        close = row["close"].to_pydatetime()
        if v["calendar_id"] == "XHKG":
            close += timedelta(minutes=10)
        if close <= instant:
            result[day.date().isoformat()] = close.isoformat()
    return result


def eligibility(v):
    if not v or v["status"] != "verified":
        return "Unmapped: verify the exact security identity before requesting history."
    if v["listing_status"] != "normal":
        return f"Listing status {v['listing_status']}: history unavailable for refresh; retained history and executions remain viewable."
    return None


class ListingInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    listing_date: date
    evidence: str = Field(min_length=10, max_length=4000)
    confirmed: bool


@router.post("/{symbol_id}/listing")
def save_listing(symbol_id: str, payload: ListingInput, request: Request):
    validate_public_evidence(
        request.app.state.market_provider.key,
        (payload.evidence,),
        "Remove credentials; record public primary listing evidence only.",
    )
    if not payload.confirmed or payload.listing_date > market.now(request).date():
        raise HTTPException(
            422,
            "Confirm a past or present official listing date and its primary source.",
        )
    with request.app.state.db.connect() as c:
        _, v = symbol_and_verification(c, symbol_id)
        if eligibility(v):
            raise HTTPException(422, "Verify a normally listed exact identity first.")
        c.execute(
            "INSERT INTO candle_listing_evidence VALUES (?,?,?,?,?)",
            (
                str(uuid4()),
                v["id"],
                payload.listing_date.isoformat(),
                payload.evidence,
                market.now(request).isoformat(),
            ),
        )
    return get_history(symbol_id, request)


@router.get("/{symbol_id}")
def get_history(symbol_id: str, request: Request):
    instant = market.now(request)
    with request.app.state.db.connect() as c:
        symbol, v = symbol_and_verification(c, symbol_id)
        evidence = listing(c, v)
        start = max(START, evidence["listing_date"]) if evidence else START
        reason = eligibility(v)
        expected = {}
        if not reason:
            try:
                expected = schedule(v, instant, start)
            except market.MarketError as error:
                reason = str(error)
        fetches = []
        for row in c.execute(
            """SELECT f.*,v.provider_symbol,v.symbol_id FROM candle_fetches f
            JOIN quote_verifications v ON v.id=f.verification_id WHERE v.symbol_id=? ORDER BY f.rowid DESC""",
            (symbol_id,),
        ):
            item = dict(row)
            item["matches_mapping"] = bool(
                v and v["status"] == "verified" and v["id"] == row["verification_id"]
            )
            item["candles"] = [
                dict(b)
                for b in c.execute(
                    "SELECT * FROM daily_candles WHERE fetch_id=? ORDER BY trade_date",
                    (row["id"],),
                )
            ]
            item["issues"] = json.loads(item.pop("issues_json"))
            fetches.append(item)
        attempt = c.execute(
            "SELECT * FROM quote_refresh_attempts WHERE symbol_id=? AND purpose='candles' ORDER BY rowid DESC LIMIT 1",
            (symbol_id,),
        ).fetchone()
        actions = [
            json.loads(a["payload"])
            for a in c.execute(
                "SELECT payload FROM company_actions WHERE symbol_id=? ORDER BY rowid",
                (symbol_id,),
            )
        ]
    return {
        "symbol_id": symbol["id"],
        "verification": v,
        "listing": evidence,
        "configured": bool(request.app.state.market_provider.key),
        "reason": reason,
        "start": start,
        "end": max(expected) if expected else None,
        "expected_sessions": list(expected),
        "fetches": fetches,
        "attempt": dict(attempt) if attempt else None,
        "company_actions": actions,
    }


def price(value):
    try:
        number = Decimal(str(value))
        if (
            not number.is_finite()
            or number <= 0
            or number.adjusted() > 17
            or number.as_tuple().exponent < -18
        ):
            raise InvalidOperation
        return format(number, "f")
    except (InvalidOperation, ValueError):
        return None


def parse_history(rows, expected):
    dated = {}
    ignored = 0
    for row in rows:
        if (
            not isinstance(row, dict)
            or not isinstance(row.get("date"), str)
            or row["date"] not in expected
        ):
            ignored += 1
            continue
        dated.setdefault(row["date"], []).append(row)
    bars, issues = [], []
    for day in expected:
        options = dated.get(day, [])
        if len(options) != 1:
            issues.append(
                {
                    "date": day,
                    "reason": "Duplicate provider rows"
                    if options
                    else "Missing provider row",
                }
            )
            continue
        row = options[0]
        fields = {k: price(row.get(k)) for k in ("open", "high", "low", "close")}
        if not all(fields.values()):
            issues.append(
                {
                    "date": day,
                    "reason": "Invalid or null raw OHLC; adjusted close cannot substitute",
                }
            )
            continue
        adjusted = price(row.get("adjusted_close"))
        warning = ""
        if Decimal(fields["low"]) > Decimal(fields["high"]) or any(
            not Decimal(fields["low"]) <= Decimal(fields[k]) <= Decimal(fields["high"])
            for k in ("open", "close")
        ):
            warning = "Ambiguous raw OHLC range: provider field eligibility is unverified. Values retained without repair; do not infer a corporate action."
        record = {"date": day, **fields, "adjusted_close": adjusted}
        bars.append(
            {
                **record,
                "quality_warning": warning,
                "regular_close_at": expected[day],
                "source_record_json": json.dumps(record),
            }
        )
    if ignored:
        issues.append(
            {
                "date": None,
                "reason": f"{ignored} out-of-range, non-session, forming or undated rows ignored",
            }
        )
    if not bars:
        raise market.MarketError(
            "no_usable_daily_history: no complete raw OHLC on expected completed sessions; retained history unchanged"
        )
    return bars, issues


@router.post("/{symbol_id}/refresh")
def refresh_history(symbol_id: str, request: Request):
    if not market._lock.acquire(blocking=False):
        raise HTTPException(
            409, "Another market refresh is running; wait for it to finish."
        )
    db, provider = request.app.state.db, request.app.state.market_provider
    started = market.now(request)
    attempt = RefreshAttempt(symbol_id, started, "candles")
    v = None
    try:
        try:
            with db.connect() as c:
                _, v = symbol_and_verification(c, symbol_id)
                attempt.verification_id = v["id"] if v else None
                reason = eligibility(v)
                if reason:
                    raise market.MarketError(reason)
                evidence = listing(c, v)
                start = max(START, evidence["listing_date"]) if evidence else START
                expected = schedule(v, started, start)
                if not expected:
                    raise market.MarketError(
                        "no_completed_sessions: no regular session has completed in the verified range"
                    )
                attempt.reserve(
                    c,
                    provider,
                    "Daily fetch interrupted; retained history unchanged",
                )
            rows, url, digest = provider.fetch(
                v["provider_symbol"], start, max(expected)
            )
            bars, issues = parse_history(rows, expected)
            fetched = market.now(request)
            with db.connect() as c:
                _, current = symbol_and_verification(c, symbol_id)
                current_listing = listing(c, current)
                if (
                    eligibility(current)
                    or current["id"] != v["id"]
                    or current_listing != evidence
                ):
                    raise market.MarketError(
                        "identity_changed: mapping or listing evidence changed during fetch; response discarded"
                    )
                identifier = str(uuid4())
                c.execute(
                    "INSERT INTO candle_fetches VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        identifier,
                        attempt.id,
                        v["id"],
                        evidence["id"] if evidence else None,
                        start,
                        max(expected),
                        fetched.isoformat(),
                        v["calendar_id"],
                        market.CALENDAR_VERSION,
                        url,
                        digest,
                        json.dumps(issues),
                    ),
                )
                for bar in bars:
                    c.execute(
                        "INSERT INTO daily_candles VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        (
                            str(uuid4()),
                            identifier,
                            bar["date"],
                            bar["open"],
                            bar["high"],
                            bar["low"],
                            bar["close"],
                            bar["adjusted_close"],
                            bar["regular_close_at"],
                            bar["source_record_json"],
                            bar["quality_warning"],
                        ),
                    )
                attempt.complete(
                    c,
                    fetched,
                    f"Daily history saved with {len(bars)} raw candles; inspect gaps and quality warnings",
                )
        except market.MarketError as error:
            with db.connect() as c:
                attempt.fail(c, market.now(request), str(error))
        return get_history(symbol_id, request)
    finally:
        market._lock.release()

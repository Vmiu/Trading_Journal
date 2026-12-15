"""Verified public identities and completed regular closes; never a FIFO engine."""

import hashlib
import json
import os
import threading
from datetime import UTC, timedelta
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from http.client import HTTPException as HttpClientError
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, build_opener
from urllib.request import Request as UrlRequest
from uuid import uuid4

import exchange_calendars as xcals
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .executions import positions
from .market_policy import MarketError, RefreshAttempt, validate_public_evidence
from .storage import Database

router = APIRouter(prefix="/api/market", tags=["market"])
CALENDAR_VERSION = (
    f"exchange_calendars {xcals.__version__}; HK CAS terminal +10m; verified 2025-2026"
)
# Future years are deliberately not asserted against an unchecked holiday schedule.
VERIFIED_YEARS = {2025, 2026}
_lock = threading.Lock()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Eodhd:
    """One documented EOD request per security. No holdings or original code supplied."""

    name = "eodhd"

    def __init__(
        self, key=None, base_url="https://eodhd.com", daily_limit=20, minute_limit=20
    ):
        self.key = key
        self.base_url = base_url
        self.daily_limit = daily_limit
        self.minute_limit = minute_limit

    def fetch(self, provider_symbol, start, end):
        if not self.key:
            raise MarketError(
                "provider_not_configured: EODHD API key is not configured; no request sent"
            )
        public_url = f"{self.base_url}/api/eod/{quote(provider_symbol, safe='')}"
        url = (
            public_url
            + "?"
            + urlencode(
                {
                    "api_token": self.key,
                    "from": start,
                    "to": end,
                    "period": "d",
                    "fmt": "json",
                }
            )
        )
        try:
            with build_opener(NoRedirect()).open(
                UrlRequest(url, headers={"Accept": "application/json"}), timeout=5
            ) as response:
                raw = response.read(1_048_577)
                if len(raw) > 1_048_576:
                    raise MarketError(
                        "invalid_response: provider response exceeds size limit"
                    )
        except HTTPError as error:
            reason = {
                401: "entitlement_required",
                403: "entitlement_required",
                404: "not_found",
                429: "rate_limited",
            }.get(error.code, "provider_unavailable")
            raise MarketError(
                f"{reason}: provider HTTP {error.code}; old observations retained"
            ) from None
        except (URLError, TimeoutError, OSError, HttpClientError):
            raise MarketError(
                "network_unavailable: could not fetch provider data; old observations retained"
            ) from None
        try:
            rows = json.loads(raw, parse_float=Decimal)
        except (ValueError, UnicodeError):
            raise MarketError(
                "invalid_response: provider did not return valid JSON"
            ) from None
        if not isinstance(rows, list):
            raise MarketError(
                "invalid_response: provider did not return a daily series"
            )
        return rows, public_url, hashlib.sha256(raw).hexdigest()


def configured_provider():
    def limit(name, default):
        try:
            return max(1, min(100000, int(os.environ.get(name, default))))
        except ValueError:
            return default

    return Eodhd(
        os.environ.get("TJ_EODHD_API_KEY"),
        daily_limit=limit("TJ_EODHD_DAILY_LIMIT", 20),
        minute_limit=limit("TJ_EODHD_MINUTE_LIMIT", 20),
    )


def initialize(db: Database):
    db.apply_migration(
        "019-close-quotes",
        """
        CREATE TABLE quote_verifications (
            id TEXT PRIMARY KEY, symbol_id TEXT NOT NULL REFERENCES symbols(id),
            provider TEXT NOT NULL, provider_symbol TEXT NOT NULL,
            calendar_id TEXT NOT NULL, listing_status TEXT NOT NULL,
            identity_json TEXT NOT NULL, evidence TEXT NOT NULL,
            verified_at TEXT NOT NULL, invalidated_at TEXT
        );
        CREATE TABLE quote_refresh_attempts (
            id TEXT PRIMARY KEY, symbol_id TEXT NOT NULL REFERENCES symbols(id),
            verification_id TEXT REFERENCES quote_verifications(id),
            attempted_at TEXT NOT NULL, completed_at TEXT,
            status TEXT NOT NULL, reason TEXT NOT NULL, request_sent INTEGER NOT NULL,
            observation_id TEXT REFERENCES price_observations(id)
        );
        CREATE TABLE quote_provenance (
            observation_id TEXT PRIMARY KEY REFERENCES price_observations(id),
            verification_id TEXT NOT NULL REFERENCES quote_verifications(id),
            calendar_id TEXT NOT NULL, calendar_version TEXT NOT NULL,
            regular_close_at TEXT NOT NULL, session_scope TEXT NOT NULL,
            source_url TEXT NOT NULL, response_sha256 TEXT NOT NULL,
            source_record_json TEXT NOT NULL
        );
    """,
    )


class Verification(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider: Literal["eodhd"] = "eodhd"
    provider_symbol: str = Field(
        min_length=1, max_length=100, pattern=r"^[A-Za-z0-9^][A-Za-z0-9.^_-]*$"
    )
    calendar_id: Literal["XHKG", "XNYS", "XNAS", "ARCX", "unknown"]
    listing_status: Literal["normal", "suspended", "delisted", "unknown"] = "normal"
    evidence: str = Field(min_length=10, max_length=4000)
    confirmed: bool


class Refresh(BaseModel):
    model_config = ConfigDict(extra="forbid")
    currency: Literal["HKD", "USD"]


def now(request):
    return request.app.state.market_clock().astimezone(UTC)


def identity(row):
    return {k: row[k] for k in ("code", "name", "market", "currency", "quote_mapping")}


def verification(c, symbol):
    row = c.execute(
        "SELECT * FROM quote_verifications WHERE symbol_id=? ORDER BY rowid DESC LIMIT 1",
        (symbol["id"],),
    ).fetchone()
    if not row:
        return None
    result = dict(row)
    result["status"] = (
        "needs_reverification"
        if row["invalidated_at"] or json.loads(row["identity_json"]) != identity(symbol)
        else "verified"
    )
    return result


@router.post("/mappings/{symbol_id}")
def verify_mapping(symbol_id: str, payload: Verification, request: Request):
    validate_public_evidence(
        request.app.state.market_provider.key,
        (payload.evidence, payload.provider_symbol),
        "Remove credentials from verification evidence; use public listing links only.",
    )
    if not payload.confirmed or not payload.evidence.strip():
        raise HTTPException(
            422,
            "Exact security identity and normal listing evidence must be checked before verification.",
        )
    with request.app.state.db.connect() as c:
        symbol = c.execute("SELECT * FROM symbols WHERE id=?", (symbol_id,)).fetchone()
        if not symbol:
            raise HTTPException(404, "Security not found.")
        hk = payload.calendar_id == "XHKG"
        us = payload.calendar_id in {"XNYS", "XNAS", "ARCX"}
        if (
            hk
            and (
                symbol["market"] != "HK"
                or symbol["currency"] != "HKD"
                or not payload.provider_symbol.endswith(".HK")
            )
        ) or (
            us
            and (
                symbol["market"] != "US"
                or symbol["currency"] != "USD"
                or not payload.provider_symbol.endswith(".US")
            )
        ):
            raise HTTPException(
                422,
                "Provider suffix, exchange calendar, original market and trading currency conflict.",
            )
        identifier = str(uuid4())
        c.execute(
            "INSERT INTO quote_verifications VALUES (?,?,?,?,?,?,?,?,?,NULL)",
            (
                identifier,
                symbol_id,
                payload.provider,
                payload.provider_symbol,
                payload.calendar_id,
                payload.listing_status,
                json.dumps(identity(symbol)),
                payload.evidence,
                now(request).isoformat(),
            ),
        )
    return {"id": identifier}


@lru_cache(maxsize=4)
def calendar(calendar_id):
    if calendar_id not in {"XHKG", "XNYS", "XNAS", "ARCX"}:
        raise MarketError("calendar_unknown: exchange calendar is not verified")
    return xcals.get_calendar(
        "XHKG" if calendar_id == "XHKG" else "XNYS",
        start="2024-12-01",
        end="2026-12-31",
    )


def sessions(calendar_id, instant):
    if instant.year not in VERIFIED_YEARS:
        raise MarketError(
            "calendar_unknown: this year is outside the checked calendar horizon (2025–2026)"
        )
    cal = calendar(calendar_id)
    rows = cal.schedule.loc[
        (instant - timedelta(days=30)).date().isoformat() : instant.date().isoformat()
    ]
    result = []
    for day, row in rows.iterrows():
        close = row["close"].to_pydatetime()
        if calendar_id == "XHKG":
            close += timedelta(minutes=10)
        result.append((day.date().isoformat(), close))
    return result


def freshness(v, observation, instant):
    if not v or v["status"] != "verified":
        return {
            "status": "Freshness unknown",
            "reason": "Identity is not verified",
            "expected_session": None,
        }
    if v["listing_status"] != "normal":
        return {
            "status": "Freshness unknown",
            "reason": f"Listing status: {v['listing_status']}",
            "expected_session": None,
        }
    try:
        matured = [
            day
            for day, close in sessions(v["calendar_id"], instant)
            if close + timedelta(minutes=60) <= instant
        ]
    except MarketError as error:
        return {
            "status": "Freshness unknown",
            "reason": str(error),
            "expected_session": None,
        }
    expected = max(matured) if matured else None
    if not observation:
        return {
            "status": "No provider close",
            "reason": "No usable observation for this verified mapping",
            "expected_session": expected,
        }
    stale = expected is not None and observation["valuation_date"] < expected
    return {
        "status": "Stale" if stale else "Current",
        "reason": "Older than latest regular session after 60-minute grace"
        if stale
        else "No matured regular session is missing",
        "expected_session": expected,
    }


def quote_states(db, currency, instant):
    holdings = positions(db, currency)
    with db.connect() as c:
        result = []
        for h in holdings:
            symbol = c.execute(
                "SELECT * FROM symbols WHERE id=?", (h["id"],)
            ).fetchone()
            v = verification(c, symbol)
            observation = c.execute(
                """SELECT p.*,q.calendar_id,q.calendar_version,q.regular_close_at,q.session_scope,q.source_url,q.response_sha256,q.source_record_json,q.verification_id FROM price_observations p JOIN quote_provenance q ON q.observation_id=p.id WHERE p.symbol_id=? ORDER BY p.recorded_at DESC,p.rowid DESC LIMIT 1""",
                (h["id"],),
            ).fetchone()
            observation = dict(observation) if observation else None
            matching = (
                observation
                if observation and v and observation["verification_id"] == v["id"]
                else None
            )
            attempt = c.execute(
                "SELECT * FROM quote_refresh_attempts WHERE symbol_id=? AND purpose='close' ORDER BY rowid DESC LIMIT 1",
                (h["id"],),
            ).fetchone()
            result.append(
                {
                    "id": h["id"],
                    "code": h["code"],
                    "name": h["name"],
                    "market": h["market"],
                    "currency": currency,
                    "suspended": h["quantity"] is None,
                    "verification": v,
                    "observation": observation,
                    "observation_matches_mapping": bool(matching),
                    "attempt": dict(attempt) if attempt else None,
                    "freshness": freshness(v, matching, instant),
                }
            )
    return result


@router.get("")
def get_quotes(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    return {
        "provider": "eodhd",
        "configured": bool(request.app.state.market_provider.key),
        "calendar_version": CALENDAR_VERSION,
        "positions": quote_states(request.app.state.db, currency, now(request)),
    }


def completed_close(rows, v, instant):
    closes = {
        day: close
        for day, close in sessions(v["calendar_id"], instant)
        if close <= instant
    }
    dated = [
        row
        for row in rows
        if isinstance(row, dict)
        and isinstance(row.get("date"), str)
        and row["date"] in closes
    ]
    if not dated:
        raise MarketError(
            "no_usable_completed_close: no close on a completed regular session"
        )
    latest = max(row["date"] for row in dated)
    options = [row for row in dated if row["date"] == latest]
    if len(options) != 1:
        raise MarketError("invalid_response: duplicate latest-session closes")
    row = options[0]
    try:
        price = Decimal(str(row.get("close")))
        if (
            not price.is_finite()
            or price <= 0
            or price.adjusted() > 17
            or price.as_tuple().exponent < -18
        ):
            raise InvalidOperation
    except (InvalidOperation, ValueError):
        raise MarketError(
            "no_usable_completed_close: latest completed row has an invalid price; old observations retained"
        ) from None
    return (
        latest,
        format(price, "f"),
        closes[latest],
        json.dumps({"date": latest, "close": format(price, "f")}),
    )


@router.post("/refresh")
def refresh_quotes(payload: Refresh, request: Request):
    if not _lock.acquire(blocking=False):
        raise HTTPException(
            409, "Another close refresh is running; wait for it to finish."
        )
    try:
        db = request.app.state.db
        provider = request.app.state.market_provider
        for holding in positions(db, payload.currency):
            started = now(request)
            attempt = RefreshAttempt(holding["id"], started, "close")
            v = None
            try:
                with db.connect() as c:
                    symbol = c.execute(
                        "SELECT * FROM symbols WHERE id=?", (holding["id"],)
                    ).fetchone()
                    v = verification(c, symbol)
                    attempt.verification_id = v["id"] if v else None
                    if not v or v["status"] != "verified":
                        raise MarketError(
                            "unmapped: exact identity requires verification"
                            if not v
                            else "identity_changed: verify the mapping again"
                        )
                    if v["listing_status"] != "normal":
                        raise MarketError(
                            f"listing_not_normal: {v['listing_status']}; no request sent"
                        )
                    if holding["quantity"] is None:
                        raise MarketError(
                            "quantity_suspended: resolve source history; no request sent"
                        )
                    schedule = sessions(v["calendar_id"], started)
                    attempt.reserve(
                        c,
                        provider,
                        "Refresh interrupted before completion; old observations retained",
                    )
                rows, url, digest = provider.fetch(
                    v["provider_symbol"], schedule[0][0], started.date().isoformat()
                )
                fetched = now(request)
                day, price, close, record = completed_close(rows, v, fetched)
                with db.connect() as c:
                    current_symbol = c.execute(
                        "SELECT * FROM symbols WHERE id=?", (holding["id"],)
                    ).fetchone()
                    current_v = verification(c, current_symbol)
                    current_position = next(
                        (
                            p
                            for p in positions(db, payload.currency)
                            if p["id"] == holding["id"]
                        ),
                        None,
                    )
                    if (
                        not current_v
                        or current_v["id"] != v["id"]
                        or current_v["status"] != "verified"
                    ):
                        raise MarketError(
                            "identity_changed: mapping changed during fetch; response discarded"
                        )
                    if not current_position or current_position["quantity"] is None:
                        raise MarketError(
                            "position_changed: position is no longer eligible; response discarded"
                        )
                    previous = c.execute(
                        "SELECT valuation_date FROM price_observations WHERE symbol_id=? AND source_kind='provider' AND provider=? AND provider_symbol=? ORDER BY valuation_date DESC LIMIT 1",
                        (holding["id"], provider.name, v["provider_symbol"]),
                    ).fetchone()
                    if previous and day < previous["valuation_date"]:
                        raise MarketError(
                            "older_response: provider result predates a retained close; old observations retained"
                        )
                    identifier = str(uuid4())
                    c.execute(
                        "INSERT INTO price_observations VALUES (?,?,?,?,?,?,?,?,?,?,?,0)",
                        (
                            identifier,
                            holding["id"],
                            price,
                            day,
                            fetched.isoformat(),
                            fetched.isoformat(),
                            "EODHD daily regular close",
                            "provider",
                            provider.name,
                            v["provider_symbol"],
                            "unadjusted",
                        ),
                    )
                    c.execute(
                        "INSERT INTO quote_provenance VALUES (?,?,?,?,?,?,?,?,?)",
                        (
                            identifier,
                            v["id"],
                            v["calendar_id"],
                            CALENDAR_VERSION,
                            close.isoformat(),
                            "regular",
                            url,
                            digest,
                            record,
                        ),
                    )
                    attempt.complete(
                        c,
                        fetched,
                        "Completed regular close saved; selected basis unchanged",
                        identifier,
                    )
            except MarketError as error:
                with db.connect() as c:
                    attempt.fail(c, now(request), str(error))
        return get_quotes(request, payload.currency)
    finally:
        _lock.release()

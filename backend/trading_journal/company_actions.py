"""Immutable, explicitly supplied unsupported company-action facts. No adjustments."""

import json
from datetime import UTC, date, datetime, time
from typing import Literal
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .executions import SymbolInput, resolve_symbol
from .storage import Database

router = APIRouter(prefix="/api/company-actions", tags=["company-actions"])


class ActionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol_id: str | None = None
    symbol: SymbolInput | None = None
    details: str = Field(min_length=1, max_length=8000)
    effective_date: date | None = None
    effective_time: str | None = Field(default=None, max_length=30)
    timezone: str | None = Field(default=None, max_length=100)
    effective_information: str = Field(min_length=1, max_length=4000)
    source: str = Field(min_length=1, max_length=4000)
    reference: str = Field(default="", max_length=200)
    report_period: str = Field(default="", max_length=200)


def initialize(db: Database):
    db.apply_migration(
        "007-company-actions",
        """
        CREATE TABLE company_actions (
            id TEXT PRIMARY KEY, symbol_id TEXT NOT NULL REFERENCES symbols(id),
            payload TEXT NOT NULL, created_at TEXT NOT NULL
        );
    """,
    )


def projection_facts(c, currency, as_of=None):
    facts = []
    for row in c.execute(
        """SELECT a.*,s.code,s.name,s.market,s.currency,s.quote_mapping
        FROM company_actions a JOIN symbols s ON s.id=a.symbol_id
        WHERE s.currency=? ORDER BY a.rowid""",
        (currency,),
    ):
        payload = json.loads(row["payload"])
        if as_of and payload["effective_date"] and payload["effective_date"] > as_of:
            continue
        facts.append(
            {
                **dict(row),
                **payload,
                "kind": "COMPANY_ACTION",
                "side": "COMPANY_ACTION",
                "trade_date": payload["effective_date"] or "",
                "trade_time": payload["effective_time"],
                "quantity": "0",
                "net_settlement": None,
            }
        )
    return facts


def insert_actions(c, ordered, currency, as_of=None):
    """Insert a fixed impact boundary, outside user-adjustable Execution order.

    Date-only boundaries include their whole day. An unknown date affects all
    history; no synthetic timestamp is stored. A timed boundary preserves only
    facts demonstrably earlier, respecting existing dependency order.
    """
    for action in projection_facts(c, currency, as_of):
        action["origin"] = dict(
            c.execute(
                "SELECT * FROM fact_origins WHERE kind='COMPANY_ACTION' AND record_id=?",
                (action["id"],),
            ).fetchone()
        )
        action["order_status"] = "Company action impact boundary"
        index = len(ordered)
        for i, fact in enumerate(ordered):
            if fact["symbol_id"] != action["symbol_id"]:
                continue
            if (
                not action["trade_date"]
                or fact["trade_date"] > action["trade_date"]
                or (
                    fact["trade_date"] == action["trade_date"]
                    and (
                        not action["trade_time"]
                        or not fact["trade_time"]
                        or fact.get("timezone") != action["timezone"]
                        or time.fromisoformat(fact["trade_time"]).tzinfo is not None
                        or time.fromisoformat(fact["trade_time"])
                        >= time.fromisoformat(action["trade_time"])
                    )
                )
            ):
                index = i
                break
        ordered.insert(index, action)
    return ordered


@router.post("", status_code=201)
def save(record: ActionInput, request: Request):
    from .history import encode, origin

    if not all(
        v.strip() for v in (record.details, record.effective_information, record.source)
    ):
        raise HTTPException(
            422,
            "Preserve original event details, available effective information and source evidence.",
        )
    if record.effective_time:
        try:
            parsed = time.fromisoformat(record.effective_time)
            if parsed.tzinfo is not None:
                raise ValueError()
        except ValueError:
            raise HTTPException(
                422,
                "Effective time must be a local time; preserve timezone separately.",
            )
    if record.timezone:
        try:
            ZoneInfo(record.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            raise HTTPException(422, "Use a valid IANA timezone or leave it unknown.")
    record_id = str(uuid4())
    with request.app.state.db.connect() as c:
        if bool(record.symbol_id) == bool(record.symbol):
            raise HTTPException(
                422, "Select an existing security or supply its original identity."
            )
        symbol_id = record.symbol_id or resolve_symbol(c, record.symbol)
        symbol = c.execute("SELECT * FROM symbols WHERE id=?", (symbol_id,)).fetchone()
        if not symbol:
            raise HTTPException(422, "Select an existing affected security.")
        original = {
            k: symbol[k]
            for k in ("code", "name", "market", "currency", "quote_mapping")
        }
        c.execute(
            "INSERT INTO company_actions VALUES (?,?,?,?)",
            (
                record_id,
                symbol_id,
                encode(
                    {
                        **record.model_dump(mode="json"),
                        "symbol_id": symbol_id,
                        "symbol": original,
                    }
                ),
                datetime.now(UTC).isoformat(),
            ),
        )
        origin(
            c,
            "COMPANY_ACTION",
            record_id,
            metadata={
                "source": record.source,
                "reference": record.reference,
                "report_period": record.report_period,
                "order_basis": "Explicit company-action impact boundary; no ratio adjustment",
            },
        )
    return {"id": record_id}


@router.get("")
def list_records(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    from .history import ordered_facts

    with request.app.state.db.connect() as c:
        ordered, _ = ordered_facts(c, currency)
        records = []
        for i, fact in enumerate(ordered):
            if fact["kind"] != "COMPANY_ACTION":
                continue
            affected = [
                {
                    "id": r["id"],
                    "kind": r["kind"],
                    "reference": r["reference"],
                    "date": r["trade_date"] or None,
                }
                for r in ordered[i:]
                if r["symbol_id"] == fact["symbol_id"]
            ]
            records.append(
                {
                    **json.loads(fact["payload"]),
                    **{
                        k: fact[k]
                        for k in (
                            "id",
                            "symbol_id",
                            "code",
                            "name",
                            "created_at",
                            "origin",
                        )
                    },
                    "affected_records": affected,
                }
            )
    return {"records": records}

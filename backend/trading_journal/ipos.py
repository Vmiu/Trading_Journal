"""IPO acquisition facts and immutable correction/deletion recovery history."""

import json
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .executions import DecimalText, SymbolInput, project
from .storage import Database

router = APIRouter(prefix="/api/ipos", tags=["ipos"])


class IpoInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: SymbolInput
    event_date: date
    quantity: DecimalText
    total_cost: DecimalText | None = None
    actual_acquisition_date: date | None = None
    reference: str = Field(default="", max_length=200)
    source: str = Field(min_length=1, max_length=4000)
    report_period: str = Field(default="", max_length=200)


class ChangeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)
    basis: str = Field(min_length=1, max_length=4000)
    record: IpoInput


class DeleteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)
    basis: str = Field(min_length=1, max_length=4000)
    confirmed: Literal[True]


def initialize(db: Database):
    db.apply_migration(
        "004-ipos",
        """
        CREATE TABLE ipo_records (
            id TEXT PRIMARY KEY, symbol_id TEXT NOT NULL REFERENCES symbols(id),
            currency TEXT NOT NULL, payload TEXT NOT NULL, revision INTEGER NOT NULL,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
        );
        CREATE TABLE ipo_revisions (
            record_id TEXT NOT NULL REFERENCES ipo_records(id), revision INTEGER NOT NULL,
            payload TEXT NOT NULL, action TEXT NOT NULL, recorded_at TEXT NOT NULL,
            basis TEXT NOT NULL, PRIMARY KEY(record_id,revision)
        );
    """,
    )


def projection_facts(connection, currency, as_of=None):
    rows = connection.execute(
        """SELECT i.*, s.code,s.name,s.market,s.quote_mapping
        FROM ipo_records i JOIN symbols s ON s.id=i.symbol_id
        WHERE i.currency=? AND i.deleted_at IS NULL ORDER BY i.rowid""",
        (currency,),
    )
    facts = []
    for row in rows:
        fact = json.loads(row["payload"])
        if as_of and fact["event_date"] > as_of:
            continue
        facts.append(
            {
                **dict(row),
                "side": "IPO",
                "trade_date": fact["event_date"],
                "trade_time": None,
                "statement_order": 0,
                "quantity": fact["quantity"],
                "net_settlement": fact["total_cost"],
                "reference": fact["reference"],
                "source_kind": "IPO",
                "source_id": row["id"],
                "estimated": False,
                "actual_acquisition_date": fact["actual_acquisition_date"],
            }
        )
    return facts


def visible(row):
    return {
        **json.loads(row["payload"]),
        **{
            k: row[k]
            for k in (
                "id",
                "symbol_id",
                "revision",
                "created_at",
                "updated_at",
                "deleted_at",
            )
        },
    }


def find(connection, record_id):
    row = connection.execute(
        "SELECT * FROM ipo_records WHERE id=?", (record_id,)
    ).fetchone()
    if not row:
        raise HTTPException(404, "IPO record not found.")
    return row


def payload(record, connection):
    if (
        record.actual_acquisition_date
        and record.actual_acquisition_date > record.event_date
    ):
        raise HTTPException(
            422,
            "Actual acquisition date must be on or before the IPO date when quantity becomes available.",
        )
    if Decimal(record.quantity) <= 0:
        raise HTTPException(422, "Quantity must be greater than zero.")
    if not record.source.strip():
        raise HTTPException(
            422, "Preserve source evidence, including what remains unknown."
        )
    from .executions import resolve_symbol

    symbol_id = resolve_symbol(connection, record.symbol)
    return symbol_id, json.dumps(record.model_dump(mode="json"), ensure_ascii=False)


@router.get("")
def list_records(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    with request.app.state.db.connect() as c:
        records = [
            visible(r)
            for r in c.execute(
                "SELECT * FROM ipo_records WHERE currency=? ORDER BY rowid DESC",
                (currency,),
            )
        ]
    return {
        "records": [r for r in records if not r["deleted_at"]],
        "deleted_records": [r for r in records if r["deleted_at"]],
    }


@router.get("/{record_id}")
def get_record(record_id: str, request: Request):
    with request.app.state.db.connect() as c:
        record = visible(find(c, record_id))
        history = [
            {
                "revision": r["revision"],
                "action": r["action"],
                "basis": r["basis"],
                "recorded_at": r["recorded_at"],
                "fact": json.loads(r["payload"]),
            }
            for r in c.execute(
                "SELECT * FROM ipo_revisions WHERE record_id=? ORDER BY revision",
                (record_id,),
            )
        ]
    return {**record, "history": history}


def create_ipo(
    c, record: IpoInput, *, basis="Manual entry", source_order=None, metadata=None
):
    record_id, now = str(uuid4()), datetime.now(UTC).isoformat()
    symbol_id, saved = payload(record, c)
    c.execute(
        "INSERT INTO ipo_records VALUES (?,?,?,?,?,?,?,NULL)",
        (record_id, symbol_id, record.symbol.currency, saved, 1, now, now),
    )
    c.execute(
        "INSERT INTO ipo_revisions VALUES (?,?,?,?,?,?)",
        (record_id, 1, saved, "created", now, basis),
    )
    from .history import origin

    origin(c, "IPO", record_id, source_order, metadata)
    return {"id": record_id, "revision": 1}


@router.post("", status_code=201)
def create_record(record: IpoInput, request: Request):
    with request.app.state.db.connect() as c:
        result = create_ipo(c, record)
        project(c, record.symbol.currency)
    return result


@router.post("/{record_id}")
def update_record(record_id: str, change: ChangeInput, request: Request):
    raise HTTPException(
        409, "Review the impact using /api/history/preview, then /api/history/apply."
    )


@router.post("/{record_id}/delete")
def delete_record(record_id: str, deletion: DeleteInput, request: Request):
    raise HTTPException(
        409,
        "Review and confirm deletion using /api/history/preview, then /api/history/apply.",
    )

"""Independent income and charge facts; never part of execution cost."""

import json
from datetime import UTC, date, datetime
from decimal import Decimal, localcontext
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .storage import Database

router = APIRouter(prefix="/api/income-charges", tags=["income-charges"])
DecimalText = Annotated[str, Field(pattern=r"^[0-9]{1,18}(\.[0-9]{1,8})?$")]


class SourceInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str = Field(min_length=1, max_length=200)
    status: Literal["available", "unavailable"]
    text: str | None = Field(default=None, max_length=20000)


class RecordInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: Literal["dividend", "rebate", "account_charge"]
    event_date: date | None = None
    currency: Literal["HKD", "USD"]
    income_amount: DecimalText | None = None
    charge_amount: DecimalText | None = None
    reference: str = Field(default="", max_length=200)
    symbol_id: str | None = Field(default=None, max_length=100)
    description: str = Field(default="", max_length=2000)
    report_period: str = Field(default="", max_length=200)
    notes: str = Field(default="", max_length=4000)
    sources: list[SourceInput] = Field(default_factory=list, max_length=20)


class ChangeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)
    basis: str = Field(min_length=1, max_length=4000)
    record: RecordInput


class DeleteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)
    basis: str = Field(min_length=1, max_length=4000)
    confirmed: Literal[True]


def initialize(db: Database):
    db.apply_migration(
        "006-income-charges",
        """
        CREATE TABLE income_charge_records (
            id TEXT PRIMARY KEY, currency TEXT NOT NULL, payload TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
    """,
    )
    db.apply_migration(
        "006-income-charges-history",
        """
        ALTER TABLE income_charge_records ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE income_charge_records ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
        ALTER TABLE income_charge_records ADD COLUMN deleted_at TEXT;
        ALTER TABLE income_charge_records ADD COLUMN symbol_id TEXT REFERENCES symbols(id);
        CREATE TABLE income_charge_revisions (
            record_id TEXT NOT NULL REFERENCES income_charge_records(id),
            revision INTEGER NOT NULL, payload TEXT NOT NULL, action TEXT NOT NULL,
            recorded_at TEXT NOT NULL, basis TEXT NOT NULL,
            PRIMARY KEY(record_id, revision)
        );
    """,
    )
    # Upgrade original manual records once, retaining their original timestamp.
    with db.connect() as connection:
        rows = connection.execute(
            "SELECT * FROM income_charge_records WHERE updated_at=''"
        ).fetchall()
        for row in rows:
            payload = json.loads(row["payload"])
            connection.execute(
                "UPDATE income_charge_records SET updated_at=created_at,symbol_id=? WHERE id=?",
                (payload.get("symbol_id"), row["id"]),
            )
            connection.execute(
                "INSERT INTO income_charge_revisions VALUES (?,?,?,?,?,?)",
                (
                    row["id"],
                    1,
                    row["payload"],
                    "created",
                    row["created_at"],
                    "Manual entry",
                ),
            )


def visible_record(row):
    payload = json.loads(row["payload"])
    # Keep optional fields explicit for records saved by the initial migration.
    defaults = RecordInput.model_validate(
        {k: v for k, v in payload.items() if k in RecordInput.model_fields}
    ).model_dump(mode="json")
    return {
        **defaults,
        **payload,
        **{
            key: row[key]
            for key in ("id", "revision", "created_at", "updated_at", "deleted_at")
        },
    }


def saved_payload(record: RecordInput, connection):
    symbol = None
    if record.symbol_id:
        row = connection.execute(
            "SELECT * FROM symbols WHERE id=?", (record.symbol_id,)
        ).fetchone()
        if not row or row["currency"] != record.currency:
            raise HTTPException(
                422,
                "Choose a saved security in the record currency, or leave the association unknown.",
            )
        symbol = dict(row)
    for source in record.sources:
        if not source.label.strip() or (
            source.status == "available" and not (source.text or "").strip()
        ):
            raise HTTPException(
                422, "Available sources need a label and preserved evidence text."
            )
        if source.status == "unavailable" and source.text is not None:
            raise HTTPException(422, "Unavailable source evidence must remain unknown.")
    return json.dumps(
        {**record.model_dump(mode="json"), "symbol": symbol}, ensure_ascii=False
    )


def find_record(connection, record_id):
    row = connection.execute(
        "SELECT * FROM income_charge_records WHERE id=?", (record_id,)
    ).fetchone()
    if not row:
        raise HTTPException(404, "Income or charge record not found.")
    return row


@router.get("")
def list_records(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    with request.app.state.db.connect() as connection:
        rows = connection.execute(
            "SELECT * FROM income_charge_records WHERE currency=? ORDER BY rowid DESC",
            (currency,),
        ).fetchall()
    records = [visible_record(row) for row in rows if row["deleted_at"] is None]
    deleted = [visible_record(row) for row in rows if row["deleted_at"] is not None]
    with localcontext() as ctx:
        ctx.prec = 60
        summary = {
            key: format(
                sum(
                    (Decimal(r[key]) for r in records if r[key] is not None), Decimal(0)
                ),
                "f",
            )
            if any(r[key] is not None for r in records)
            else None
            for key in ("income_amount", "charge_amount")
        }
    summary.update(
        {
            "unknown_income_count": sum(r["income_amount"] is None for r in records),
            "unknown_charge_count": sum(r["charge_amount"] is None for r in records),
        }
    )
    return {"records": records, "deleted_records": deleted, "summary": summary}


@router.get("/{record_id}")
def get_record(record_id: str, request: Request):
    with request.app.state.db.connect() as connection:
        record = visible_record(find_record(connection, record_id))
        history = [
            {
                "revision": row["revision"],
                "action": row["action"],
                "recorded_at": row["recorded_at"],
                "basis": row["basis"],
                "fact": json.loads(row["payload"]),
            }
            for row in connection.execute(
                "SELECT * FROM income_charge_revisions WHERE record_id=? ORDER BY revision",
                (record_id,),
            )
        ]
    return {**record, "history": history}


def create_income(connection, record: RecordInput, *, basis="Manual entry"):
    record_id, now = str(uuid4()), datetime.now(UTC).isoformat()
    payload = saved_payload(record, connection)
    connection.execute(
        "INSERT INTO income_charge_records (id,currency,payload,created_at,revision,updated_at,symbol_id) VALUES (?,?,?,?,?,?,?)",
        (record_id, record.currency, payload, now, 1, now, record.symbol_id),
    )
    connection.execute(
        "INSERT INTO income_charge_revisions VALUES (?,?,?,?,?,?)",
        (record_id, 1, payload, "created", now, basis),
    )
    return {"id": record_id, "revision": 1}


@router.post("", status_code=201)
def create_record(record: RecordInput, request: Request):
    with request.app.state.db.connect() as connection:
        result = create_income(connection, record)
    return result


@router.post("/{record_id}")
def update_record(record_id: str, change: ChangeInput, request: Request):
    with request.app.state.db.connect() as connection:
        return update_connection(connection, record_id, change)


def update_connection(connection, record_id, change):
    if not change.basis.strip():
        raise HTTPException(422, "Enter the basis for this correction.")
    now = datetime.now(UTC).isoformat()
    row = find_record(connection, record_id)
    if row["revision"] != change.expected_revision or row["deleted_at"]:
        raise HTTPException(
            409,
            "This record changed in another view. Close the form, refresh and review the latest version before retrying.",
        )
    payload = saved_payload(change.record, connection)
    revision = row["revision"] + 1
    cursor = connection.execute(
        "UPDATE income_charge_records SET currency=?,payload=?,revision=?,updated_at=?,symbol_id=? WHERE id=? AND revision=? AND deleted_at IS NULL",
        (
            change.record.currency,
            payload,
            revision,
            now,
            change.record.symbol_id,
            record_id,
            change.expected_revision,
        ),
    )
    if cursor.rowcount != 1:
        raise HTTPException(
            409, "This record changed. Refresh and review the latest version."
        )
    connection.execute(
        "INSERT INTO income_charge_revisions VALUES (?,?,?,?,?,?)",
        (record_id, revision, payload, "corrected", now, change.basis),
    )
    return {"id": record_id, "revision": revision}


@router.post("/{record_id}/delete")
def delete_record(record_id: str, deletion: DeleteInput, request: Request):
    if not deletion.basis.strip():
        raise HTTPException(422, "Enter the basis for deleting this record.")
    now = datetime.now(UTC).isoformat()
    with request.app.state.db.connect() as connection:
        row = find_record(connection, record_id)
        if row["revision"] != deletion.expected_revision or row["deleted_at"]:
            raise HTTPException(
                409,
                "This record changed in another view. Refresh and review the latest version before deleting.",
            )
        revision = row["revision"] + 1
        cursor = connection.execute(
            "UPDATE income_charge_records SET revision=?,updated_at=?,deleted_at=? WHERE id=? AND revision=? AND deleted_at IS NULL",
            (revision, now, now, record_id, deletion.expected_revision),
        )
        if cursor.rowcount != 1:
            raise HTTPException(
                409, "This record changed. Refresh and review the latest version."
            )
        connection.execute(
            "INSERT INTO income_charge_revisions VALUES (?,?,?,?,?,?)",
            (record_id, revision, row["payload"], "deleted", now, deletion.basis),
        )
    return {"id": record_id, "revision": revision}

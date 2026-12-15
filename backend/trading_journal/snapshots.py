"""Independent reported facts; snapshots never mutate execution facts or positions."""

import json
from datetime import UTC, date, datetime
from decimal import Decimal, localcontext
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import executions
from .storage import Database

router = APIRouter(prefix="/api/snapshots", tags=["snapshots"])
Currency = Literal["HKD", "USD"]
DecimalText = Annotated[str, Field(pattern=r"^[0-9]{1,18}(\.[0-9]{1,8})?$")]


class Fact(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ReportedAmount(Fact):
    currency: Currency
    amount: DecimalText | None = None


class Holding(Fact):
    symbol_id: str | None = None
    code: str = Field(min_length=1, max_length=40)
    description_as_printed: str = Field(min_length=1, max_length=500)
    market: Literal["HK", "US"]
    currency: Currency
    opening_quantity: DecimalText | None = None
    closing_quantity: DecimalText | None = None
    market_unit_price: DecimalText | None = None
    reported_market_value: DecimalText | None = None


class Statement(Fact):
    reporting_currency: Currency
    report_period: str | None = Field(default=None, max_length=500)
    start_date: date | None = None
    end_date: date | None = None
    period_basis: str | None = Field(default=None, max_length=2000)
    quantity_basis: Literal["settlement", "trade-date", "other", "unspecified"] = (
        "unspecified"
    )
    hkd_per_usd: DecimalText | None = None
    holdings: list[Holding] = Field(default_factory=list, max_length=1000)
    reported_portfolio_values: list[ReportedAmount] = Field(
        default_factory=list, max_length=100
    )
    notes: str = Field(default="", max_length=10000)

    @model_validator(mode="after")
    def ordered_dates(self):
        if self.start_date and self.end_date and self.start_date > self.end_date:
            raise ValueError("Start date must not follow end date.")
        if self.hkd_per_usd is not None and Decimal(self.hkd_per_usd) <= 0:
            raise ValueError("A reported exchange rate must be positive.")
        return self


class StatementRecord(Fact):
    fact: Statement
    basis: str = Field(min_length=1, max_length=2000)
    base_revision: int | None = Field(default=None, ge=1)


SignedDecimalText = Annotated[str, Field(pattern=r"^-?[0-9]{1,18}(\.[0-9]{1,8})?$")]


class AccountAmount(Fact):
    currency: Currency
    amount: SignedDecimalText | None = None


class Component(Fact):
    category: str = Field(min_length=1, max_length=500)
    currency: Currency
    reported_balance: SignedDecimalText | None = None
    reported_hkd_equivalent: SignedDecimalText | None = None


class Account(Fact):
    reporting_currency: Currency
    as_of_date: date
    date_basis: str = Field(min_length=1, max_length=2000)
    components: list[Component] = Field(default_factory=list, max_length=1000)
    reported_totals: list[AccountAmount] = Field(default_factory=list, max_length=100)
    notes: str = Field(default="", max_length=10000)


class AccountRecord(Fact):
    fact: Account
    basis: str = Field(min_length=1, max_length=2000)
    base_revision: int | None = Field(default=None, ge=1)


def initialize(db: Database):
    db.apply_migration(
        "008-snapshot-revisions",
        """
        CREATE TABLE snapshots (id TEXT PRIMARY KEY, kind TEXT NOT NULL);
        CREATE TABLE snapshot_revisions (
            snapshot_id TEXT NOT NULL REFERENCES snapshots(id),
            revision INTEGER NOT NULL, recorded_at TEXT NOT NULL,
            basis TEXT NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(snapshot_id, revision)
        );
    """,
    )


def validate_symbols(connection, fact):
    for holding in fact.holdings:
        if holding.symbol_id:
            row = connection.execute(
                "SELECT currency FROM symbols WHERE id=?", (holding.symbol_id,)
            ).fetchone()
            if not row or row["currency"] != holding.currency:
                raise HTTPException(
                    422,
                    "Select a saved security in the holding's currency, or leave it unlinked.",
                )


def save_connection(connection, kind, record, snapshot_id=None):
    if not record.basis.strip():
        raise HTTPException(422, "Record basis is required.")
    creating = snapshot_id is None
    snapshot_id = snapshot_id or str(uuid4())
    if kind == "statement":
        validate_symbols(connection, record.fact)
    if creating:
        connection.execute("INSERT INTO snapshots VALUES (?,?)", (snapshot_id, kind))
        next_revision = 1
    else:
        row = connection.execute(
            """SELECT MAX(r.revision) AS current_revision FROM snapshots s
            JOIN snapshot_revisions r ON r.snapshot_id=s.id WHERE s.id=? AND s.kind=?""",
            (snapshot_id, kind),
        ).fetchone()
        if not row or row["current_revision"] is None:
            raise HTTPException(404, "Snapshot not found.")
        if record.base_revision != row["current_revision"]:
            raise HTTPException(
                409,
                "This snapshot has a newer revision. Close the editor, reload and review it before correcting again. Your input is still here.",
            )
        next_revision = row["current_revision"] + 1
    connection.execute(
        "INSERT INTO snapshot_revisions VALUES (?,?,?,?,?)",
        (
            snapshot_id,
            next_revision,
            datetime.now(UTC).isoformat(),
            record.basis,
            record.fact.model_dump_json(),
        ),
    )
    return {"id": snapshot_id, "revision": next_revision}


def save(db, kind, record, snapshot_id=None):
    with db.connect() as connection:
        return save_connection(connection, kind, record, snapshot_id)


def read(db, kind, currency):
    with db.connect() as connection:
        rows = connection.execute(
            """SELECT s.id, r.* FROM snapshots s JOIN snapshot_revisions r
            ON r.snapshot_id=s.id WHERE s.kind=? ORDER BY s.rowid DESC, r.revision DESC""",
            (kind,),
        ).fetchall()
    records = {}
    for row in rows:
        snapshot_id = row["id"]
        records.setdefault(snapshot_id, {"id": snapshot_id, "revisions": []})[
            "revisions"
        ].append(
            {
                "revision": row["revision"],
                "recorded_at": row["recorded_at"],
                "basis": row["basis"],
                "fact": json.loads(row["payload"]),
            }
        )

    def includes_currency(fact):
        return (
            fact["reporting_currency"] == currency
            or any(
                item["currency"] == currency
                for item in fact["holdings" if kind == "statement" else "components"]
            )
            or any(
                amount["currency"] == currency
                for amount in fact[
                    "reported_portfolio_values"
                    if kind == "statement"
                    else "reported_totals"
                ]
            )
        )

    # Corrections may change a component currency. Retained revisions must remain
    # discoverable in their original currency view too.
    return [
        record
        for record in records.values()
        if any(includes_currency(revision["fact"]) for revision in record["revisions"])
    ]


@router.post("/statements", status_code=201)
def create_statement(record: StatementRecord, request: Request):
    return save(request.app.state.db, "statement", record)


@router.post("/statements/{snapshot_id}")
def correct_statement(snapshot_id: str, record: StatementRecord, request: Request):
    return save(request.app.state.db, "statement", record, snapshot_id)


def compare_statement(db, fact):
    comparisons = []
    positions_by_currency = {}
    for holding in fact["holdings"]:
        if not fact["end_date"] or not holding["symbol_id"]:
            comparisons.append(
                {
                    "available": False,
                    "reason": "Comparison unavailable: link a security and supply the report end date.",
                }
            )
            continue
        currency = holding["currency"]
        with db.connect() as connection:
            symbol = connection.execute(
                "SELECT currency FROM symbols WHERE id=?", (holding["symbol_id"],)
            ).fetchone()
        if not symbol or symbol["currency"] != currency:
            comparisons.append(
                {
                    "available": False,
                    "reason": "Comparison unavailable: linked security currency no longer matches the original report.",
                }
            )
            continue
        if currency not in positions_by_currency:
            positions_by_currency[currency] = {
                p["id"]: p
                for p in executions.positions(db, currency, as_of=fact["end_date"])
            }
        position = positions_by_currency[currency].get(holding["symbol_id"])
        quantity = position["quantity"] if position else "0"
        if quantity is None:
            comparisons.append(
                {
                    "available": False,
                    "reason": "Comparison unavailable: trade-derived quantity is suspended or unknown.",
                }
            )
            continue
        with localcontext() as ctx:
            ctx.prec = 60
            difference = (
                format(Decimal(holding["closing_quantity"]) - Decimal(quantity), "f")
                if holding["closing_quantity"] is not None
                else None
            )
        comparisons.append(
            {"available": True, "quantity": quantity, "difference": difference}
        )
    return comparisons


@router.get("/statements")
def statements(request: Request, currency: Currency = "HKD"):
    records = read(request.app.state.db, "statement", currency)
    for record in records:
        for revision in record["revisions"]:
            revision["comparisons"] = compare_statement(
                request.app.state.db, revision["fact"]
            )
    return records


@router.post("/accounts", status_code=201)
def create_account(record: AccountRecord, request: Request):
    return save(request.app.state.db, "account", record)


@router.post("/accounts/{snapshot_id}")
def correct_account(snapshot_id: str, record: AccountRecord, request: Request):
    return save(request.app.state.db, "account", record, snapshot_id)


@router.get("/accounts")
def accounts(request: Request, currency: Currency = "HKD"):
    return read(request.app.state.db, "account", currency)

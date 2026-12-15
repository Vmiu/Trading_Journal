"""Opening estimates are source facts, never fabricated BUY executions."""

from datetime import UTC, date, datetime
from decimal import Decimal, localcontext
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .executions import DecimalText, SymbolInput, decimal_text
from .storage import Database

router = APIRouter(prefix="/api/opening-positions", tags=["opening positions"])


class OpeningInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: SymbolInput
    observation_date: date
    quantity: DecimalText
    proxy_price: DecimalText
    price_source_date: date
    price_source: str = Field(min_length=1, max_length=2000)
    estimation_basis: str = Field(min_length=1, max_length=4000)
    actual_acquisition_date: date | None = None


def initialize(db: Database):
    db.apply_migration(
        "003-opening-positions",
        """
        CREATE TABLE opening_positions (
            id TEXT PRIMARY KEY, symbol_id TEXT NOT NULL REFERENCES symbols(id)
        );
        CREATE TABLE opening_position_revisions (
            id TEXT PRIMARY KEY, opening_position_id TEXT NOT NULL REFERENCES opening_positions(id),
            recorded_at TEXT NOT NULL, reason TEXT NOT NULL,
            observation_date TEXT NOT NULL, quantity TEXT NOT NULL, proxy_price TEXT NOT NULL,
            price_source_date TEXT NOT NULL, price_source TEXT NOT NULL,
            estimation_basis TEXT NOT NULL, actual_acquisition_date TEXT
        );
    """,
    )


def current_facts(connection, currency, include_deleted=False):
    return connection.execute(
        """SELECT o.id, o.symbol_id, o.deleted_at, r.*,
        s.code, s.name, s.market, s.currency, s.quote_mapping
        FROM opening_positions o JOIN symbols s ON s.id=o.symbol_id
        JOIN opening_position_revisions r ON r.rowid=(
            SELECT MAX(v.rowid) FROM opening_position_revisions v WHERE v.opening_position_id=o.id)
        WHERE s.currency=? AND (? OR o.deleted_at IS NULL) ORDER BY r.observation_date, o.rowid""",
        (currency, include_deleted),
    ).fetchall()


def projection_facts(connection, currency, as_of=None):
    facts = []
    with localcontext() as ctx:
        ctx.prec = 60
        for row in current_facts(connection, currency):
            if as_of and row["observation_date"] > as_of:
                continue
            facts.append(
                {
                    **dict(row),
                    "id": row["opening_position_id"],
                    "side": "OPENING_POSITION",
                    "trade_date": row["observation_date"],
                    "trade_time": None,
                    "statement_order": -1,
                    "reference": "Opening Position",
                    "net_settlement": decimal_text(
                        Decimal(row["quantity"]) * Decimal(row["proxy_price"])
                    ),
                    "source_kind": "OPENING_POSITION",
                    "source_id": row["opening_position_id"],
                    "estimated": True,
                }
            )
    return facts


@router.get("")
def list_openings(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    with request.app.state.db.connect() as connection, localcontext() as ctx:
        ctx.prec = 60
        return [
            {
                **dict(r),
                "id": r["opening_position_id"],
                "revision": connection.execute(
                    "SELECT COUNT(*) FROM opening_position_revisions WHERE opening_position_id=?",
                    (r["opening_position_id"],),
                ).fetchone()[0],
                "proxy_cost": decimal_text(
                    Decimal(r["quantity"]) * Decimal(r["proxy_price"])
                ),
            }
            for r in current_facts(connection, currency)
        ]


def validate(opening):
    if Decimal(opening.quantity) <= 0:
        raise HTTPException(422, "Quantity must be greater than zero.")
    if not all(
        v.strip()
        for v in [
            opening.symbol.code,
            opening.symbol.name,
            opening.price_source,
            opening.estimation_basis,
        ]
    ):
        raise HTTPException(
            422, "Security identity, price source and estimation basis are required."
        )
    if (
        opening.actual_acquisition_date
        and opening.actual_acquisition_date > opening.observation_date
    ):
        raise HTTPException(
            422, "Actual acquisition date cannot follow the observation date."
        )


def append_revision(connection, opening_id, opening, reason, action="corrected"):
    connection.execute(
        """INSERT INTO opening_position_revisions
        (id,opening_position_id,recorded_at,reason,observation_date,quantity,proxy_price,
        price_source_date,price_source,estimation_basis,actual_acquisition_date,action)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            str(uuid4()),
            opening_id,
            datetime.now(UTC).isoformat(),
            reason,
            opening.observation_date.isoformat(),
            opening.quantity,
            opening.proxy_price,
            opening.price_source_date.isoformat(),
            opening.price_source,
            opening.estimation_basis,
            opening.actual_acquisition_date.isoformat()
            if opening.actual_acquisition_date
            else None,
            action,
        ),
    )


def create_opening(
    connection,
    opening: OpeningInput,
    *,
    basis="Initial opening estimate",
    source_order=None,
    metadata=None,
):
    validate(opening)
    from .executions import resolve_symbol

    symbol_id = resolve_symbol(connection, opening.symbol)
    opening_id = str(uuid4())
    connection.execute(
        "INSERT INTO opening_positions (id,symbol_id) VALUES (?,?)",
        (opening_id, symbol_id),
    )
    append_revision(connection, opening_id, opening, basis, "created")
    from .history import origin

    origin(connection, "OPENING_POSITION", opening_id, source_order, metadata)
    return {"id": opening_id}


@router.post("", status_code=201)
def save_opening(opening: OpeningInput, request: Request):
    with request.app.state.db.connect() as connection:
        result = create_opening(connection, opening)
        from .executions import project

        project(connection, opening.symbol.currency)
    return result


class CorrectionInput(OpeningInput):
    correction_reason: str = Field(min_length=1, max_length=4000)


@router.get("/{opening_id}/revisions")
def list_revisions(opening_id: str, request: Request):
    with request.app.state.db.connect() as connection:
        if not connection.execute(
            "SELECT id FROM opening_positions WHERE id=?", (opening_id,)
        ).fetchone():
            raise HTTPException(404, "Opening position not found.")
        rows = connection.execute(
            "SELECT * FROM opening_position_revisions WHERE opening_position_id=? ORDER BY rowid",
            (opening_id,),
        ).fetchall()
        with localcontext() as ctx:
            ctx.prec = 60
            return [
                {
                    **dict(r),
                    "proxy_cost": decimal_text(
                        Decimal(r["quantity"]) * Decimal(r["proxy_price"])
                    ),
                }
                for r in rows
            ]


@router.post("/{opening_id}")
def correct_opening(opening_id: str, opening: CorrectionInput, request: Request):
    raise HTTPException(
        409, "Review the impact using /api/history/preview, then /api/history/apply."
    )

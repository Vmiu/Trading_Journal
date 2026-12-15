"""Original execution facts and a shared FIFO position / sale projection."""

import sqlite3
from datetime import date, time
from decimal import Decimal, localcontext
from typing import Annotated, Literal
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .storage import Database

router = APIRouter(prefix="/api", tags=["executions"])
DecimalText = Annotated[str, Field(pattern=r"^[0-9]{1,18}(\.[0-9]{1,8})?$")]


class SymbolInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=200)
    market: Literal["HK", "US"]
    currency: Literal["HKD", "USD"]
    quote_mapping: str = Field(default="", max_length=100)


class BuyInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: SymbolInput
    trade_date: date
    quantity: DecimalText
    price: DecimalText | None = None
    net_settlement: DecimalText | None = None
    trade_time: str | None = None
    timezone: str | None = Field(default=None, max_length=100)
    settlement_date: date | None = None
    reference: str = Field(default="", max_length=200)
    report_period: str = Field(default="", max_length=200)
    fee_status: Literal["undisclosed", "known"] = "undisclosed"
    fee_amount: DecimalText | None = None
    fees_complete: bool = False


def initialize(db: Database):
    db.apply_migration(
        "001-executions",
        """
        CREATE TABLE symbols (
            id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL,
            market TEXT NOT NULL, currency TEXT NOT NULL, quote_mapping TEXT NOT NULL,
            UNIQUE(code, market, currency)
        );
        CREATE TABLE executions (
            id TEXT PRIMARY KEY, symbol_id TEXT NOT NULL REFERENCES symbols(id),
            side TEXT NOT NULL, trade_date TEXT NOT NULL, quantity TEXT NOT NULL,
            price TEXT NOT NULL, net_settlement TEXT NOT NULL
        );
    """,
    )

    db.apply_migration(
        "002-execution-metadata",
        """
        ALTER TABLE executions ADD COLUMN trade_time TEXT;
        ALTER TABLE executions ADD COLUMN timezone TEXT;
        ALTER TABLE executions ADD COLUMN settlement_date TEXT;
        ALTER TABLE executions ADD COLUMN reference TEXT NOT NULL DEFAULT '';
        ALTER TABLE executions ADD COLUMN report_period TEXT NOT NULL DEFAULT '';
        ALTER TABLE executions ADD COLUMN fee_status TEXT NOT NULL DEFAULT 'undisclosed';
        ALTER TABLE executions ADD COLUMN fee_amount TEXT;
    """,
    )

    # SQLite cannot drop NOT NULL in place. Copy the original rowid explicitly:
    # it is the stable statement ordering key, independent of execution UUIDs.
    db.apply_migration(
        "004-nullable-execution-amounts",
        """
        CREATE TABLE executions_nullable (
            id TEXT PRIMARY KEY, symbol_id TEXT NOT NULL REFERENCES symbols(id),
            side TEXT NOT NULL, trade_date TEXT NOT NULL, quantity TEXT NOT NULL,
            price TEXT, net_settlement TEXT, trade_time TEXT, timezone TEXT,
            settlement_date TEXT, reference TEXT NOT NULL DEFAULT '',
            report_period TEXT NOT NULL DEFAULT '',
            fee_status TEXT NOT NULL DEFAULT 'undisclosed', fee_amount TEXT
        );
        INSERT INTO executions_nullable (rowid,id,symbol_id,side,trade_date,quantity,price,net_settlement,trade_time,timezone,settlement_date,reference,report_period,fee_status,fee_amount)
        SELECT rowid,id,symbol_id,side,trade_date,quantity,price,net_settlement,trade_time,timezone,settlement_date,reference,report_period,fee_status,fee_amount FROM executions;
        DROP TABLE executions;
        ALTER TABLE executions_nullable RENAME TO executions;
    """,
    )

    db.apply_migration(
        "004-complete-total-fees",
        """
        ALTER TABLE executions ADD COLUMN fees_complete INTEGER NOT NULL DEFAULT 0;
    """,
    )


def decimal_text(value: Decimal | None) -> str | None:
    return format(value, "f") if value is not None else None


def amount(value):
    return Decimal(value) if value is not None else None


def effective_net(row):
    """Supplied net is authoritative; derive only from explicitly complete fees."""
    if row["net_settlement"] is not None:
        return Decimal(row["net_settlement"])
    if (
        row["price"] is None
        or not row["fees_complete"]
        or row["fee_amount"] is None
        or row["fee_status"] != "known"
    ):
        return None
    gross = Decimal(row["quantity"]) * Decimal(row["price"])
    fees = Decimal(row["fee_amount"])
    return gross + fees if row["side"] == "BUY" else gross - fees


def net_basis(row):
    return (
        "authoritative"
        if row["net_settlement"] is not None
        else "derived_total_fees"
        if effective_net(row) is not None
        else "unknown"
    )


def complete_cost(values):
    values = list(values)
    return sum(values, Decimal(0)) if all(v is not None for v in values) else None


def project(connection: sqlite3.Connection, currency: str, as_of: str | None = None):
    """Replay facts once for both positions and one result per sale.

    Decimal allocations consume the remaining lot cost, with the final match
    taking its exact remainder. No independently rounded unit cost is reused.
    """
    with localcontext() as ctx:
        ctx.prec = 60
        from .history import ordered_facts

        ordered, order_groups = ordered_facts(connection, currency, as_of)
        grouped = {}
        sales = []
        cycles = []
        active_cycles = {}

        def cycle_event(row, quantity_after, suspension=None):
            """Record transitions observed by this replay, never recalculate lots."""
            key = row["symbol_id"]
            cycle = active_cycles.get(key)
            if cycle is None or cycle["status"] == "Closed":
                cycle = {
                    "id": row["kind"] + ":" + row["id"],
                    "symbol_id": key,
                    "start_date": row.get("actual_acquisition_date")
                    if row["kind"] == "OPENING_POSITION"
                    else row["trade_date"] or None,
                    "observation_date": row["trade_date"] or None,
                    "end_date": None,
                    "status": "Open",
                    "events": [],
                    "sale_ids": [],
                }
                active_cycles[key] = cycle
                cycles.append(cycle)
            cycle["events"].append(
                {
                    "id": row["id"],
                    "kind": row["kind"],
                    "side": row["side"],
                    "trade_date": row["trade_date"] or None,
                    "trade_time": row.get("trade_time"),
                    "timezone": row.get("timezone"),
                    "reference": row["reference"],
                    "quantity": row["quantity"],
                    "quantity_after": decimal_text(quantity_after),
                    "order_status": row.get("order_status"),
                }
            )
            if row["side"] == "SELL":
                cycle["sale_ids"].append(row["id"])
            if suspension is not None:
                cycle["status"] = "Suspended"
                cycle["suspension"] = suspension
            elif quantity_after == 0:
                cycle["status"] = "Closed"
                cycle["end_date"] = row["trade_date"]

        for row in ordered:
            key = row["symbol_id"]
            if key not in grouped:
                grouped[key] = {
                    "id": key,
                    **{
                        k: row[k]
                        for k in ("code", "name", "market", "currency", "quote_mapping")
                    },
                    "lots": [],
                }
            lots = grouped[key]["lots"]
            if row["kind"] == "COMPANY_ACTION" and "suspension" not in grouped[key]:
                grouped[key]["suspension"] = {
                    "date": row["effective_date"],
                    "time": row["effective_time"],
                    "company_action_id": row["id"],
                    "reason": "Company action is unsupported. Quantity, cost and P&L remain suspended; saving facts or entering a ratio does not process the event.",
                    "source": row["source"],
                    "details": row["details"],
                    "effective_information": row["effective_information"],
                    "affected_records": [],
                }
            quantity = Decimal(row["quantity"])
            available = sum((lot["quantity"] for lot in lots), Decimal(0))
            if (
                "suspension" not in grouped[key]
                and row["side"] == "SELL"
                and quantity > available
            ):
                grouped[key]["suspension"] = {
                    "date": row["trade_date"],
                    "execution_id": row["id"],
                    "requested": row["quantity"],
                    "available": decimal_text(available),
                    "reason": "Sale exceeds available quantity. Check missing acquisitions or same-day order.",
                    "affected_records": [],
                }
            if "suspension" in grouped[key]:
                suspension = grouped[key]["suspension"]
                suspension["affected_records"].append(
                    {
                        "kind": row["kind"],
                        "id": row["id"],
                        "side": row["side"],
                        "reference": row["reference"],
                        "date": row["trade_date"],
                    }
                )
                if row["side"] == "SELL":
                    sales.append(
                        {
                            "id": row["id"],
                            "symbol_id": key,
                            "code": row["code"],
                            "trade_date": row["trade_date"],
                            "reference": row["reference"],
                            "quantity": row["quantity"],
                            "net_proceeds": None,
                            "matched_cost": None,
                            "realized_pnl": None,
                            "relative_cost_return": None,
                            "matches": [],
                            "estimated": False,
                            "exclusion_reason": "suspended quantity history",
                            "suspension": suspension,
                        }
                    )
                cycle_event(row, None, suspension)
                continue
            if row["side"] in ("BUY", "OPENING_POSITION", "IPO"):
                lots.append(
                    {
                        "execution_id": row["id"] if row["side"] == "BUY" else None,
                        "source_kind": row.get("source_kind", "BUY"),
                        "source_id": row.get("source_id", row["id"]),
                        "estimated": row.get("estimated", False),
                        "order_status": row["order_status"],
                        "actual_acquisition_date": row.get("actual_acquisition_date")
                        if row["side"] != "BUY"
                        else row["trade_date"],
                        "reference": row["reference"],
                        "trade_date": row["trade_date"],
                        "quantity": quantity,
                        "original_quantity": quantity,
                        "original_cost": amount(row["net_settlement"]),
                        "cost": amount(row["net_settlement"]),
                    }
                )
                cycle_event(row, available + quantity)
                continue
            matches = []
            remaining = quantity
            for lot in lots:
                if remaining == 0:
                    break
                if lot["quantity"] == 0:
                    continue
                matched = min(remaining, lot["quantity"])
                cost = (
                    None
                    if lot["cost"] is None
                    else (
                        lot["cost"]
                        if matched == lot["quantity"]
                        else lot["original_cost"] * matched / lot["original_quantity"]
                    )
                )
                lot["quantity"] -= matched
                if cost is not None:
                    lot["cost"] -= cost
                remaining -= matched
                matches.append(
                    {
                        "buy_execution_id": lot["execution_id"],
                        **{
                            k: lot[k]
                            for k in (
                                "source_kind",
                                "source_id",
                                "estimated",
                                "order_status",
                                "actual_acquisition_date",
                            )
                        },
                        "reference": lot["reference"],
                        "trade_date": lot["trade_date"],
                        "quantity": decimal_text(matched),
                        "cost": decimal_text(cost),
                    }
                )
            cost = complete_cost(amount(m["cost"]) for m in matches)
            proceeds = amount(row["net_settlement"])
            profit = (
                proceeds - cost if proceeds is not None and cost is not None else None
            )
            sales.append(
                {
                    "id": row["id"],
                    "symbol_id": key,
                    "code": row["code"],
                    "trade_date": row["trade_date"],
                    "reference": row["reference"],
                    "quantity": row["quantity"],
                    "net_proceeds": row["net_settlement"],
                    "matched_cost": decimal_text(cost),
                    "realized_pnl": decimal_text(profit),
                    "relative_cost_return": (
                        decimal_text(profit / cost * 100)
                        if profit is not None and cost not in (None, 0)
                        else None
                    ),
                    "matches": matches,
                    "exclusion_reason": "unknown matched cost"
                    if cost is None
                    else "unknown net proceeds"
                    if proceeds is None
                    else None,
                    "estimated": any(m["estimated"] for m in matches),
                    "order_status": "User specified order"
                    if row["order_status"] == "User specified order"
                    or any(m["order_status"] == "User specified order" for m in matches)
                    else "Order assumed"
                    if row["order_status"] == "Order assumed"
                    or any(m["order_status"] == "Order assumed" for m in matches)
                    else "Recorded times",
                }
            )
            cycle_event(row, available - quantity)
        sale_by_id = {sale["id"]: sale for sale in sales}
        for cycle in cycles:
            cycle_sales = [sale_by_id[sid] for sid in cycle["sale_ids"]]
            cycle["known_sale_count"] = sum(
                s["realized_pnl"] is not None for s in cycle_sales
            )
            cycle["realized_pnl"] = (
                decimal_text(
                    complete_cost(amount(s["realized_pnl"]) for s in cycle_sales)
                )
                if cycle["status"] != "Suspended"
                else None
            )
            cycle["exclusion_reasons"] = list(
                dict.fromkeys(
                    s["exclusion_reason"] for s in cycle_sales if s["exclusion_reason"]
                )
            )
            cycle["estimated"] = any(s["estimated"] for s in cycle_sales)
        positions = []
        cost_audit = []
        for position in grouped.values():
            lots = position.pop("lots")
            # Additive audit emitted from this same authoritative replay, including closed lots.
            for lot in lots:
                allocations = [
                    m
                    for sale in sales
                    for m in sale["matches"]
                    if m["source_kind"] == lot["source_kind"]
                    and m["source_id"] == lot["source_id"]
                ]
                allocated = sum(
                    (Decimal(m["cost"]) for m in allocations if m["cost"] is not None),
                    Decimal(0),
                )
                cost_audit.append(
                    {
                        "symbol_id": position["id"],
                        "source_kind": lot["source_kind"],
                        "source_id": lot["source_id"],
                        "original_quantity": decimal_text(lot["original_quantity"]),
                        "remaining_quantity": decimal_text(lot["quantity"]),
                        "allocated_quantity": decimal_text(
                            sum(
                                (Decimal(m["quantity"]) for m in allocations),
                                Decimal(0),
                            )
                        ),
                        "original_cost": decimal_text(lot["original_cost"]),
                        "remaining_cost": decimal_text(lot["cost"]),
                        "allocated_cost": decimal_text(allocated)
                        if lot["original_cost"] is not None
                        else None,
                        "suspended": "suspension" in position,
                    }
                )
            quantity = sum((lot["quantity"] for lot in lots), Decimal(0))
            if "suspension" in position:
                positions.append(
                    {
                        **position,
                        "quantity": None,
                        "remaining_cost": None,
                        "average_cost": None,
                        "known_remaining_cost": None,
                        "unknown_cost_quantity": None,
                        "estimated": False,
                    }
                )
                continue
            if quantity == 0:
                continue
            cost = complete_cost(lot["cost"] for lot in lots if lot["quantity"] > 0)
            positions.append(
                {
                    **position,
                    "quantity": decimal_text(quantity),
                    "remaining_cost": decimal_text(cost),
                    "known_remaining_cost": decimal_text(
                        sum(
                            (
                                lot["cost"]
                                for lot in lots
                                if lot["quantity"] > 0 and lot["cost"] is not None
                            ),
                            Decimal(0),
                        )
                    )
                    if any(
                        lot["quantity"] > 0 and lot["cost"] is not None for lot in lots
                    )
                    else None,
                    "unknown_cost_quantity": decimal_text(
                        sum(
                            (lot["quantity"] for lot in lots if lot["cost"] is None),
                            Decimal(0),
                        )
                    ),
                    "average_cost": decimal_text(cost / quantity)
                    if cost is not None
                    else None,
                    "estimated": any(
                        lot["estimated"] and lot["quantity"] > 0 for lot in lots
                    ),
                }
            )
        return {
            "positions": sorted(positions, key=lambda p: p["code"]),
            "sales": list(reversed(sales)),
            "order_groups": order_groups,
            "cycles": cycles,
            "cost_audit": cost_audit,
        }


def positions(db: Database, currency: str, as_of: str | None = None):
    with db.connect() as connection:
        return project(connection, currency, as_of)["positions"]


def filtered_sales(connection, currency, exclude_estimated):
    sales = project(connection, currency)["sales"]
    return sales, [s for s in sales if not (exclude_estimated and s["estimated"])]


@router.get("/sale-results")
def get_sale_results(
    request: Request,
    currency: Literal["HKD", "USD"] = "HKD",
    exclude_estimated: bool = False,
):
    with request.app.state.db.connect() as connection:
        return filtered_sales(connection, currency, exclude_estimated)[1]


@router.get("/sale-result-summary")
def get_sale_summary(
    request: Request,
    currency: Literal["HKD", "USD"] = "HKD",
    exclude_estimated: bool = False,
):
    with request.app.state.db.connect() as connection:
        all_sales, included = filtered_sales(connection, currency, exclude_estimated)
        with localcontext() as ctx:
            ctx.prec = 60
            return {
                "sale_count": len(included),
                "estimated_count": sum(s["estimated"] for s in all_sales),
                "excluded_count": len(all_sales) - len(included),
                "coverage": {
                    key: sum(s[key] is not None for s in included)
                    for key in ("net_proceeds", "matched_cost", "realized_pnl")
                },
                **{
                    key: decimal_text(
                        sum(
                            (Decimal(s[key]) for s in included if s[key] is not None),
                            Decimal(0),
                        )
                    )
                    if any(s[key] is not None for s in included)
                    else None
                    for key in ("net_proceeds", "matched_cost", "realized_pnl")
                },
            }


@router.get("/positions")
def get_positions(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    return positions(request.app.state.db, currency)


@router.get("/symbols")
def list_symbols(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    with request.app.state.db.connect() as connection:
        return [
            dict(row)
            for row in connection.execute(
                "SELECT * FROM symbols WHERE currency=? ORDER BY code", (currency,)
            )
        ]


@router.post("/symbols/{symbol_id}")
def update_symbol(symbol_id: str, symbol: SymbolInput, request: Request):
    if not symbol.code.strip() or not symbol.name.strip():
        raise HTTPException(422, "Original symbol and name are required.")
    try:
        with request.app.state.db.connect() as connection:
            original = connection.execute(
                "SELECT * FROM symbols WHERE id=?", (symbol_id,)
            ).fetchone()
            if original and any(
                original[key] != getattr(symbol, key)
                for key in ("code", "name", "market", "currency", "quote_mapping")
            ):
                from .valuations import utc_now

                connection.execute(
                    "UPDATE quote_verifications SET invalidated_at=? WHERE symbol_id=? AND invalidated_at IS NULL",
                    (utc_now(), symbol_id),
                )
            cursor = connection.execute(
                "UPDATE symbols SET code=?, name=?, market=?, currency=?, quote_mapping=? WHERE id=?",
                (
                    symbol.code,
                    symbol.name,
                    symbol.market,
                    symbol.currency,
                    symbol.quote_mapping,
                    symbol_id,
                ),
            )
            if cursor.rowcount != 1:
                raise HTTPException(404, "Security not found.")
    except sqlite3.IntegrityError:
        raise HTTPException(
            409,
            "Another security already has this original symbol, market and currency.",
        )
    return {"id": symbol_id}


@router.get("/executions")
def list_executions(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    with request.app.state.db.connect() as connection:
        rows = connection.execute(
            """SELECT e.*, s.code, s.name, s.market, s.currency, s.quote_mapping
            FROM executions e JOIN symbols s ON s.id=e.symbol_id
            WHERE s.currency=? AND e.deleted_at IS NULL ORDER BY e.trade_date DESC, e.rowid DESC""",
            (currency,),
        ).fetchall()
        with localcontext() as ctx:
            ctx.prec = 60
            return [
                {
                    **dict(row),
                    "effective_net_settlement": decimal_text(effective_net(row)),
                    "net_settlement_basis": net_basis(row),
                    "net_adjustment": None
                    if effective_net(row) is None or row["price"] is None
                    else decimal_text(
                        effective_net(row)
                        - Decimal(row["price"]) * Decimal(row["quantity"])
                        if row["side"] == "BUY"
                        else Decimal(row["price"]) * Decimal(row["quantity"])
                        - effective_net(row)
                    ),
                }
                for row in rows
            ]


@router.post("/executions/buys", status_code=201)
def save_buy(buy: BuyInput, request: Request):
    return save_execution(buy, request, "BUY")


@router.post("/executions/sells", status_code=201)
def save_sell(sell: BuyInput, request: Request):
    return save_execution(sell, request, "SELL")


def validate_execution(buy: BuyInput):
    if Decimal(buy.quantity) <= 0:
        raise HTTPException(422, "Quantity must be greater than zero.")
    if buy.trade_time:
        try:
            time.fromisoformat(buy.trade_time)
        except ValueError:
            raise HTTPException(422, "Trade time must be a valid local time.")
    if buy.timezone:
        try:
            ZoneInfo(buy.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            raise HTTPException(422, "Use an IANA time zone such as Asia/Hong_Kong.")
    if buy.fee_status == "known" and buy.fee_amount is None:
        raise HTTPException(
            422, "Enter a disclosed fee amount, including zero when known."
        )
    if buy.fee_status == "undisclosed" and buy.fee_amount is not None:
        raise HTTPException(422, "Undisclosed fees must remain unknown.")
    if buy.fees_complete and (buy.fee_status != "known" or buy.fee_amount is None):
        raise HTTPException(
            422,
            "Complete total fees require a known disclosed amount, including zero when known.",
        )
    s = buy.symbol
    if not s.code.strip() or not s.name.strip():
        raise HTTPException(422, "Original symbol and name are required.")


def resolve_symbol(connection, symbol: SymbolInput):
    """Resolve original identity inside the caller's transaction; never infer a mapping."""
    if not symbol.code.strip() or not symbol.name.strip():
        raise HTTPException(422, "Original symbol and name are required.")
    existing = connection.execute(
        "SELECT * FROM symbols WHERE code=? AND market=? AND currency=?",
        (symbol.code, symbol.market, symbol.currency),
    ).fetchone()
    if existing and any(
        existing[k] != getattr(symbol, k) for k in ("name", "quote_mapping")
    ):
        raise HTTPException(
            409,
            "This security already exists with different metadata. Choose the saved security or edit it first.",
        )
    if existing:
        return existing["id"]
    symbol_id = str(uuid4())
    connection.execute(
        "INSERT INTO symbols VALUES (?,?,?,?,?,?)",
        (
            symbol_id,
            symbol.code,
            symbol.name,
            symbol.market,
            symbol.currency,
            symbol.quote_mapping,
        ),
    )
    return symbol_id


def create_execution(
    connection,
    buy: BuyInput,
    side: str,
    *,
    basis="Manual entry",
    source_order=None,
    metadata=None,
):
    """Create a validated initial fact/version in the caller's transaction."""
    validate_execution(buy)
    symbol_id = resolve_symbol(connection, buy.symbol)
    execution_id = str(uuid4())
    connection.execute(
        """INSERT INTO executions
        (id,symbol_id,side,trade_date,quantity,price,net_settlement,trade_time,timezone,settlement_date,reference,report_period,fee_status,fee_amount,fees_complete)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            execution_id,
            symbol_id,
            side,
            buy.trade_date.isoformat(),
            buy.quantity,
            buy.price,
            buy.net_settlement,
            buy.trade_time,
            buy.timezone,
            buy.settlement_date.isoformat() if buy.settlement_date else None,
            buy.reference,
            buy.report_period,
            buy.fee_status,
            buy.fee_amount,
            buy.fees_complete,
        ),
    )
    from .history import audit_execution, origin

    origin(connection, "EXECUTION", execution_id, source_order, metadata)
    audit_execution(connection, execution_id, "created", basis)
    return {"id": execution_id}


def save_execution(buy: BuyInput, request: Request, side: str):
    with request.app.state.db.connect() as connection:
        result = create_execution(connection, buy, side)
        project(connection, buy.symbol.currency)
    return result

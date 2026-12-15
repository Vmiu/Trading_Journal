"""Immutable price observations, explicit selection, and FIFO-derived valuations."""

from datetime import UTC, date, datetime
from decimal import Decimal, localcontext
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .executions import DecimalText, decimal_text, positions
from .storage import Database

router = APIRouter(prefix="/api/valuations", tags=["valuations"])


class ManualPrice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol_id: str
    price: DecimalText
    valuation_date: date
    source: str = Field(min_length=1, max_length=1000)
    adjustment_basis: Literal[
        "unadjusted", "split_adjusted", "total_return_adjusted", "unspecified"
    ] = "unspecified"


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    observation_id: str | None


def initialize(db: Database):
    db.apply_migration(
        "016-price-observations",
        """
        CREATE TABLE price_observations (
            id TEXT PRIMARY KEY, symbol_id TEXT NOT NULL REFERENCES symbols(id),
            price TEXT NOT NULL, valuation_date TEXT NOT NULL,
            recorded_at TEXT NOT NULL, retrieved_at TEXT,
            source TEXT NOT NULL, source_kind TEXT NOT NULL,
            provider TEXT, provider_symbol TEXT,
            adjustment_basis TEXT NOT NULL, manual INTEGER NOT NULL
        );
        CREATE TABLE valuation_selections (
            symbol_id TEXT PRIMARY KEY REFERENCES symbols(id),
            observation_id TEXT REFERENCES price_observations(id),
            selected_at TEXT NOT NULL
        );
    """,
    )


def utc_now():
    return datetime.now(UTC).isoformat()


@router.post("/observations")
def record_manual_price(payload: ManualPrice, request: Request):
    if not payload.source.strip():
        raise HTTPException(422, "Price source is required.")
    identifier = str(uuid4())
    with request.app.state.db.connect() as connection:
        if not connection.execute(
            "SELECT id FROM symbols WHERE id=?", (payload.symbol_id,)
        ).fetchone():
            raise HTTPException(404, "Security not found.")
        connection.execute(
            """INSERT INTO price_observations
            (id,symbol_id,price,valuation_date,recorded_at,retrieved_at,source,source_kind,provider,provider_symbol,adjustment_basis,manual)
            VALUES (?,?,?,?,?,NULL,?,'manual',NULL,NULL,?,1)""",
            (
                identifier,
                payload.symbol_id,
                payload.price,
                payload.valuation_date.isoformat(),
                utc_now(),
                payload.source,
                payload.adjustment_basis,
            ),
        )
    # Insertion deliberately never changes the user's selected basis.
    return {"id": identifier}


@router.post("/selections/{symbol_id}")
def select_price(symbol_id: str, payload: Selection, request: Request):
    with request.app.state.db.connect() as connection:
        if not connection.execute(
            "SELECT id FROM symbols WHERE id=?", (symbol_id,)
        ).fetchone():
            raise HTTPException(404, "Security not found.")
        if (
            payload.observation_id is not None
            and not connection.execute(
                "SELECT id FROM price_observations WHERE id=? AND symbol_id=?",
                (payload.observation_id, symbol_id),
            ).fetchone()
        ):
            raise HTTPException(422, "Selected price must belong to this security.")
        connection.execute(
            """INSERT INTO valuation_selections VALUES (?,?,?)
            ON CONFLICT(symbol_id) DO UPDATE SET observation_id=excluded.observation_id, selected_at=excluded.selected_at""",
            (symbol_id, payload.observation_id, utc_now()),
        )
    return {"saved": True}


@router.get("")
def get_valuations(
    request: Request, currency: Literal["HKD", "USD"] = "HKD", as_of: date | None = None
):
    db = request.app.state.db
    holdings = positions(db, currency, as_of.isoformat() if as_of else None)
    with db.connect() as connection:
        observations = [
            dict(row)
            for row in connection.execute(
                """SELECT p.* FROM price_observations p JOIN symbols s ON s.id=p.symbol_id
            WHERE s.currency=? ORDER BY p.recorded_at DESC,p.rowid DESC""",
                (currency,),
            )
        ]
        selections = {
            row["symbol_id"]: dict(row)
            for row in connection.execute(
                "SELECT v.* FROM valuation_selections v JOIN symbols s ON s.id=v.symbol_id WHERE s.currency=?",
                (currency,),
            )
        }
    by_id = {observation["id"]: observation for observation in observations}
    with localcontext() as context:
        context.prec = 60
        for holding in holdings:
            selected = selections.get(holding["id"], {})
            observation = by_id.get(selected.get("observation_id"))
            quantity = holding["quantity"]
            cost = holding["remaining_cost"]
            value = (
                Decimal(quantity) * Decimal(observation["price"])
                if quantity is not None and observation
                else None
            )
            pnl = (
                value - Decimal(cost)
                if value is not None and cost is not None
                else None
            )
            holding.update(
                {
                    "selected_observation": observation,
                    "selected_at": selected.get("selected_at"),
                    "market_value": decimal_text(value),
                    "unrealized_pnl": decimal_text(pnl),
                    "relative_cost_return": decimal_text(pnl / Decimal(cost) * 100)
                    if pnl is not None and Decimal(cost) != 0
                    else None,
                }
            )

        def missing(holding, metric):
            reasons = []
            if holding["quantity"] is None:
                return [
                    "Quantity suspended: "
                    + holding.get("suspension", {}).get(
                        "reason", "Check source history"
                    )
                ]
            if metric != "market_value" and holding["remaining_cost"] is None:
                reasons.append("Unknown remaining cost")
            if metric != "remaining_cost" and holding["selected_observation"] is None:
                reasons.append("No selected price")
            return reasons

        metrics = {}
        for metric in ("market_value", "remaining_cost", "unrealized_pnl"):
            included = [holding for holding in holdings if not missing(holding, metric)]
            metrics[metric] = {
                "amount": decimal_text(
                    sum((Decimal(h[metric]) for h in included), Decimal(0))
                )
                if included
                else None,
                "included": [h["code"] for h in included],
                "estimated_count": sum(h["estimated"] for h in included),
                "excluded": [
                    {"code": h["code"], "reasons": missing(h, metric)}
                    for h in holdings
                    if missing(h, metric)
                ],
                "total": len(holdings),
            }
        pnl_set = [h for h in holdings if not missing(h, "unrealized_pnl")]
        denominator = sum((Decimal(h["remaining_cost"]) for h in pnl_set), Decimal(0))
        metrics["relative_cost_return"] = {
            **metrics["unrealized_pnl"],
            "amount": decimal_text(
                Decimal(metrics["unrealized_pnl"]["amount"]) / denominator * 100
            )
            if pnl_set and denominator != 0
            else None,
            "denominator": decimal_text(denominator) if pnl_set else None,
        }
        total_value = metrics["market_value"]["amount"]
        for holding in holdings:
            holding["weight"] = (
                decimal_text(
                    Decimal(holding["market_value"]) / Decimal(total_value) * 100
                )
                if holding["market_value"] is not None
                and total_value is not None
                and Decimal(total_value) != 0
                else None
            )
        dates = sorted(
            {
                h["selected_observation"]["valuation_date"]
                for h in holdings
                if h["market_value"] is not None
            }
        )
    # Do not serialize internal Decimal FIFO lots; the cost projection owns them.
    return {
        "currency": currency,
        "as_of": as_of.isoformat() if as_of else None,
        "positions": [{k: v for k, v in h.items() if k != "lots"} for h in holdings],
        "observations": observations,
        "metrics": metrics,
        "valuation_dates": dates,
    }

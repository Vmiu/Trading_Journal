"""Currency-scoped analysis of one authoritative Sale Result per SELL."""

from datetime import date
from decimal import Decimal, localcontext
from typing import Literal

from fastapi import APIRouter, HTTPException, Request

from .executions import decimal_text, effective_net, project
from .income_charges import visible_record

router = APIRouter(prefix="/api/realized-analysis")


def query_sales(
    connection,
    currency,
    *,
    start=None,
    end=None,
    symbol_id=None,
    strategy_id=None,
    exclude_estimated=False,
):
    """Replay all facts, then restrict results. Shared grouped-sales seam for analysis.

    Rows retain projection matches, stable SELL identity, own Review strategy and
    explicit inclusion/reasons; excluded monetary details are never zero-filled.
    """
    facts = {
        r["id"]: r
        for r in connection.execute(
            """SELECT e.*, s.name security_name, s.market security_market, t.id strategy_id, t.name strategy FROM executions e
        JOIN symbols s ON s.id=e.symbol_id
        LEFT JOIN execution_reviews r ON r.execution_id=e.id
        LEFT JOIN review_strategies t ON t.id=r.strategy_id
        WHERE s.currency=? AND e.deleted_at IS NULL""",
            (currency,),
        )
    }
    activity = daily_activity(connection, currency)
    sales = []
    for sale in project(connection, currency)["sales"]:
        fact = facts[sale["id"]]
        if (
            (start and sale["trade_date"] < start)
            or (end and sale["trade_date"] > end)
            or (symbol_id and sale["symbol_id"] != symbol_id)
            or (strategy_id == "untagged" and fact["strategy_id"] is not None)
            or (
                strategy_id
                and strategy_id != "untagged"
                and fact["strategy_id"] != strategy_id
            )
        ):
            continue
        reasons = []
        if sale.get("suspension"):
            reasons.append("Suspended quantity history")
        else:
            if sale["matched_cost"] is None:
                reasons.append("Unknown matched cost")
            if sale["net_proceeds"] is None:
                reasons.append("Unknown net proceeds")
        if exclude_estimated and sale["estimated"]:
            reasons.append("Estimated sale excluded in full")
        sales.append(
            {
                **sale,
                **duration(sale),
                "daily_activity_count": activity[sale["trade_date"]],
                "activity_group": activity_band(activity[sale["trade_date"]]),
                "strategy_id": fact["strategy_id"],
                "strategy_group": fact["strategy"] or "Untagged",
                "security_group": f"{sale['code']} · {fact['security_name']} · {fact['security_market']}",
                "recorded_net_proceeds": decimal_text(effective_net(fact)),
                "included": not reasons,
                "reasons": reasons,
            }
        )
    return sales


ACTIVITY_BANDS = ("1–2 per day", "3–5 per day", "6+ per day")


def daily_activity(connection, currency):
    return {
        r["trade_date"]: r["count"]
        for r in connection.execute(
            """SELECT e.trade_date, COUNT(*) count FROM executions e JOIN symbols s ON s.id=e.symbol_id
        WHERE s.currency=? AND e.deleted_at IS NULL AND e.side IN ('BUY', 'SELL') GROUP BY e.trade_date""",
            (currency,),
        )
    }


def activity_band(count):
    return ACTIVITY_BANDS[0 if count <= 2 else 1 if count <= 5 else 2]


def activity_groups(connection, currency, sales, start, end):
    days = {
        day: count
        for day, count in daily_activity(connection, currency).items()
        if (not start or day >= start) and (not end or day <= end)
    }
    return [
        {
            "id": label,
            "label": label,
            "activity_count": sum(
                count for count in days.values() if activity_band(count) == label
            ),
            **metrics([s for s in sales if s["activity_group"] == label]),
        }
        for label in ACTIVITY_BANDS
        if any(activity_band(count) == label for count in days.values())
    ]


DURATION_BANDS = (
    "0 days",
    "(0, 7] days",
    "(7, 30] days",
    "(30, 90] days",
    ">90 days",
    "Unknown",
)


def duration(sale):
    matches = sale["matches"]
    if sale.get("suspension") or not matches:
        return {"duration_days": None, "duration_group": "Unknown"}
    # Older journals can contain inconsistent acquisition dates. Preserve their
    # facts and accounting, but never treat an invalid interval as a duration sample.
    if any(
        m["actual_acquisition_date"]
        and (
            m["actual_acquisition_date"] > sale["trade_date"]
            or (
                m["source_kind"] == "IPO"
                and m["actual_acquisition_date"] > m["trade_date"]
            )
        )
        for m in matches
    ):
        return {
            "duration_days": None,
            "duration_group": "Unknown",
            "duration_reason": "Actual acquisition date follows quantity availability or sale; correct the source chronology.",
        }
    if any(not m["actual_acquisition_date"] for m in matches):
        return {"duration_days": None, "duration_group": "Unknown"}
    with localcontext() as ctx:
        ctx.prec = 60
        quantity = Decimal(sale["quantity"])
        weighted_days = sum(
            (
                Decimal(m["quantity"])
                * (
                    date.fromisoformat(sale["trade_date"])
                    - date.fromisoformat(m["actual_acquisition_date"])
                ).days
                for m in matches
            ),
            Decimal(0),
        )
        # Compare exact weighted totals before division or display rounding.
        band = next(
            (
                label
                for limit, label in zip((0, 7, 30, 90), DURATION_BANDS)
                if weighted_days <= quantity * limit
            ),
            ">90 days",
        )
        return {
            "duration_days": decimal_text(weighted_days / quantity),
            "duration_group": band,
        }


def duration_groups(sales):
    return [
        {
            "id": label,
            "label": label,
            **metrics([s for s in sales if s["duration_group"] == label]),
        }
        for label in DURATION_BANDS
        if any(s["duration_group"] == label for s in sales)
    ]


def metrics(sales):
    complete = [s for s in sales if s["included"]]
    pnls = [Decimal(s["realized_pnl"]) for s in complete]
    wins, losses = [p for p in pnls if p > 0], [p for p in pnls if p < 0]
    total = sum(pnls, Decimal(0)) if pnls else None
    cost = (
        sum((Decimal(s["matched_cost"]) for s in complete), Decimal(0))
        if complete
        else None
    )
    avg_win = sum(wins) / len(wins) if wins else None
    avg_loss = sum(losses) / len(losses) if losses else None
    return {
        "sale_count": len(sales),
        "sample_count": len(complete),
        "wins": len(wins),
        "losses": len(losses),
        "breakeven": sum(p == 0 for p in pnls),
        **{
            k: decimal_text(v)
            for k, v in {
                "realized_pnl": total,
                "matched_cost": cost,
                "net_proceeds": sum(
                    (Decimal(s["net_proceeds"]) for s in complete), Decimal(0)
                )
                if complete
                else None,
                "cost_weighted_return": total / cost * 100
                if cost not in (None, 0)
                else None,
                "win_rate": Decimal(len(wins)) / len(pnls) * 100 if pnls else None,
                "average_pnl": total / len(pnls) if pnls else None,
                "average_profit": avg_win,
                "average_loss": avg_loss,
                "payoff_ratio": avg_win / abs(avg_loss)
                if avg_win is not None and avg_loss is not None
                else None,
            }.items()
        },
    }


def groups(sales, key, label_key):
    grouped = {}
    for sale in sales:
        group = sale[key]
        grouped.setdefault(group, []).append(sale)
    return sorted(
        [
            {"id": identity or "untagged", "label": rows[0][label_key], **metrics(rows)}
            for identity, rows in grouped.items()
        ],
        key=lambda g: g["label"],
    )


@router.get("")
def analysis(
    request: Request,
    currency: Literal["HKD", "USD"] = "HKD",
    start: date | None = None,
    end: date | None = None,
    symbol_id: str | None = None,
    strategy_id: str | None = None,
    exclude_estimated: bool = False,
):
    if start and end and start > end:
        raise HTTPException(422, "Start date must be on or before end date.")
    with request.app.state.db.connect() as c, localcontext() as ctx:
        ctx.prec = 60
        c.execute("BEGIN")
        start, end = str(start) if start else None, str(end) if end else None
        sales = query_sales(
            c,
            currency,
            start=start,
            end=end,
            symbol_id=symbol_id,
            strategy_id=strategy_id,
            exclude_estimated=exclude_estimated,
        )
        estimate_sales = [
            {**s, "included": s["realized_pnl"] is not None}
            for s in sales
            if s["estimated"]
        ]
        days = {}
        for sale in sales:
            if sale["included"]:
                day = days.setdefault(
                    sale["trade_date"], {"pnl": Decimal(0), "count": 0}
                )
                day["pnl"] += Decimal(sale["realized_pnl"])
                day["count"] += 1
        curve, cumulative = [], Decimal(0)
        for day, value in sorted(days.items()):
            cumulative += value["pnl"]
            curve.append(
                {
                    "date": day,
                    "sample_count": value["count"],
                    "daily_pnl": decimal_text(value["pnl"]),
                    "cumulative_pnl": decimal_text(cumulative),
                }
            )
        records = [
            visible_record(r)
            for r in c.execute(
                "SELECT * FROM income_charge_records WHERE currency=? AND deleted_at IS NULL",
                (currency,),
            )
        ]
        dated = [
            r
            for r in records
            if (not start and not end)
            or (
                r["event_date"]
                and (not start or r["event_date"] >= start)
                and (not end or r["event_date"] <= end)
            )
        ]
        return {
            "summary": metrics(sales),
            "sales": sales,
            "curve": curve,
            "by_activity": activity_groups(c, currency, sales, start, end),
            "by_duration": duration_groups(sales),
            "by_security": groups(sales, "symbol_id", "security_group"),
            "by_strategy": groups(sales, "strategy_id", "strategy_group"),
            "tagged_count": sum(s["strategy_id"] is not None for s in sales),
            "tagged_percent": decimal_text(
                Decimal(sum(s["strategy_id"] is not None for s in sales))
                / len(sales)
                * 100
            )
            if sales
            else None,
            "estimated": metrics(estimate_sales),
            "symbols": [
                dict(r)
                for r in c.execute(
                    "SELECT id,code,name FROM symbols WHERE currency=? ORDER BY code",
                    (currency,),
                )
            ],
            "strategies": [
                dict(r)
                for r in c.execute(
                    "SELECT id,name FROM review_strategies ORDER BY name COLLATE NOCASE"
                )
            ],
            "independent": {
                "count": len(dated),
                "undated_excluded": sum(r["event_date"] is None for r in records)
                if start or end
                else 0,
                **{
                    key: {
                        "amount": decimal_text(
                            sum(
                                (Decimal(r[key]) for r in dated if r[key] is not None),
                                Decimal(0),
                            )
                        )
                        if any(r[key] is not None for r in dated)
                        else None,
                        "known_count": sum(r[key] is not None for r in dated),
                    }
                    for key in ("income_amount", "charge_amount")
                },
            },
        }

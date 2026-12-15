"""Read-only discovery over stable facts and the authoritative replay."""

import json
from decimal import localcontext
from typing import Literal

from fastapi import APIRouter, Request

from .executions import decimal_text, effective_net, net_basis, project
from .reviews import attachment

router = APIRouter(prefix="/api/ledger", tags=["discovery"])


@router.get("")
def ledger(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    with request.app.state.db.connect() as c, localcontext() as ctx:
        ctx.prec = 60
        # Keep original facts, reviews and derived transitions in one read snapshot.
        c.execute("BEGIN")
        projection = project(c, currency)
        printed_names = {}
        for source in c.execute(
            """SELECT r.* FROM import_rows r
            JOIN executions e ON e.id=r.fact_id
            JOIN symbols s ON s.id=e.symbol_id
            WHERE r.fact_kind='EXECUTION' AND s.currency=? ORDER BY r.rowid""",
            (currency,),
        ):
            original = json.loads(source["raw"])
            name = original.get("description_as_printed")
            if isinstance(name, str):
                printed_names.setdefault(source["fact_id"], []).append(
                    {
                        "name": name,
                        "batch_id": source["batch_id"],
                        "locator": f"/{source['section']}/{source['ordinal']}",
                    }
                )
        origins = {
            row["record_id"]: {
                "source_order": row["source_order"],
                "metadata": json.loads(row["metadata"]),
            }
            for row in c.execute(
                """SELECT o.* FROM fact_origins o
                JOIN executions e ON e.id=o.record_id
                JOIN symbols s ON s.id=e.symbol_id
                WHERE o.kind='EXECUTION' AND s.currency=?""",
                (currency,),
            )
        }
        items = []
        for row in c.execute(
            """
            SELECT e.*, s.code, s.name, s.market, s.currency, s.quote_mapping,
                r.reason, r.notes, r.recorded_at, r.modified_at,
                t.id strategy_id, t.name strategy
            FROM executions e JOIN symbols s ON s.id=e.symbol_id
            LEFT JOIN execution_reviews r ON r.execution_id=e.id
            LEFT JOIN review_strategies t ON t.id=r.strategy_id
            WHERE s.currency=? ORDER BY e.trade_date DESC, e.rowid DESC
        """,
            (currency,),
        ).fetchall():
            items.append(
                {
                    **dict(row),
                    "effective_net_settlement": decimal_text(effective_net(row)),
                    "net_settlement_basis": net_basis(row),
                    "origin": origins.get(row["id"]),
                    "strategy_group": row["strategy"] or "Untagged",
                    "printed_names": printed_names.get(row["id"], []),
                    "attachments": [
                        attachment(a)
                        for a in c.execute(
                            "SELECT * FROM review_attachments WHERE execution_id=? ORDER BY created_at,id",
                            (row["id"],),
                        )
                    ],
                }
            )
        return {
            **projection,
            "executions": items,
            "symbols": [
                dict(row)
                for row in c.execute(
                    "SELECT * FROM symbols WHERE currency=? ORDER BY code", (currency,)
                )
            ],
        }

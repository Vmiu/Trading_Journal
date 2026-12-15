"""Read-only actual controls. Expected controls are always supplied independently."""

import json
from decimal import Decimal, localcontext

from . import executions, history
from .migration import sha


def total(values):
    known = [Decimal(str(v)) for v in values if v is not None]
    return {
        "total": str(sum(known, Decimal(0)))
        if known and len(known) == len(values)
        else None,
        "known": str(sum(known, Decimal(0))) if known else None,
        "unknown_count": len(values) - len(known),
        "count": len(values),
    }


def document_inventory(c, db):
    result = []
    root = db.path.parent.resolve()
    for row in c.execute("SELECT * FROM source_documents ORDER BY rowid"):
        d = dict(row)
        d["current_status"] = d["status"]
        if d["status"] == "available":
            path = root / (d["relative_path"] or "")
            try:
                if (
                    path.is_symlink()
                    or not path.resolve().is_relative_to(root / "sources")
                    or not path.is_file()
                    or sha(path.read_bytes()) != d["sha256"]
                ):
                    d["current_status"] = "unavailable"
            except OSError:
                d["current_status"] = "unavailable"
        result.append(d)
    return result


def actual(c, db):
    with localcontext() as ctx:
        ctx.prec = 60
        counts = {
            "statements": 0,
            "events": 0,
            "BUY": 0,
            "SELL": 0,
            "IPO": 0,
            "statement_holdings": 0,
            "income_charges": 0,
            "account_snapshots": 0,
            "opening_proxies": 0,
        }
        money = {}
        conservation = []
        effects = []
        for currency in ("HKD", "USD"):
            projection = executions.project(c, currency)
            ordered, _ = history.ordered_facts(c, currency)
            for side in ("BUY", "SELL", "IPO"):
                counts[side] += sum(f["side"] == side for f in ordered)
            counts["opening_proxies"] += sum(
                f["side"] == "OPENING_POSITION" for f in ordered
            )
            for side, label in (("BUY", "buy_outlay"), ("SELL", "sell_proceeds")):
                for k, v in total(
                    [f["net_settlement"] for f in ordered if f["side"] == side]
                ).items():
                    money[f"{currency}.{label}.{k}"] = v
            incomes = [
                json.loads(r[0])
                for r in c.execute(
                    "SELECT payload FROM income_charge_records WHERE currency=? AND deleted_at IS NULL",
                    (currency,),
                )
            ]
            counts["income_charges"] += len(incomes)
            for field in ("income_amount", "charge_amount"):
                for k, v in total([r.get(field) for r in incomes]).items():
                    money[f"{currency}.{field}.{k}"] = v
            symbols = {
                r["id"]: dict(r)
                for r in c.execute(
                    "SELECT * FROM symbols WHERE currency=?", (currency,)
                )
            }
            positions = {p["id"]: p for p in projection["positions"]}
            for sid in dict.fromkeys(f["symbol_id"] for f in ordered):
                symbol = symbols[sid]
                key = f"{currency}.{symbol['market']}.{symbol['code']}"
                p = positions.get(sid)
                sales = [s for s in projection["sales"] if s["symbol_id"] == sid]
                acquisition = [
                    f
                    for f in ordered
                    if f["symbol_id"] == sid
                    and f["side"] in ("BUY", "IPO", "OPENING_POSITION")
                ]
                values = {
                    "quantity": p["quantity"] if p else "0",
                    "remaining_cost": p["remaining_cost"] if p else "0",
                    "known_remaining_cost": p["known_remaining_cost"] if p else "0",
                    "unknown_cost_quantity": p["unknown_cost_quantity"] if p else "0",
                    "realized_pnl": total([s["realized_pnl"] for s in sales])["total"],
                    "known_realized_pnl": total([s["realized_pnl"] for s in sales])[
                        "known"
                    ],
                    "sale_count": len(sales),
                    "estimated_sale_count": sum(s["estimated"] for s in sales),
                    "unknown_sale_count": sum(s["realized_pnl"] is None for s in sales),
                    "unknown_acquisition_count": sum(
                        f["net_settlement"] is None for f in acquisition
                    ),
                    "estimated_acquisition_count": sum(
                        f.get("estimated", False) for f in acquisition
                    ),
                    "estimated_remaining": bool(p and p["estimated"]),
                    "suspended": bool(p and p.get("suspension")),
                }
                money.update({key + "." + k: v for k, v in values.items()})
                for s in sales:
                    if s["estimated"] or s["realized_pnl"] is None:
                        effects.append(
                            {
                                "currency": currency,
                                "code": symbol["code"],
                                "sale_id": s["id"],
                                "reference": s["reference"],
                                "estimated": s["estimated"],
                                "reason": s["exclusion_reason"],
                                "net_proceeds": s["net_proceeds"],
                                "matched_cost": s["matched_cost"],
                                "realized_pnl": s["realized_pnl"],
                                "matches": s["matches"],
                            }
                        )
            for lot in projection["cost_audit"]:
                # The source-side original is compared against independently accumulated actual matches and remainder.
                quantity_ok = Decimal(lot["original_quantity"]) == Decimal(
                    lot["allocated_quantity"]
                ) + Decimal(lot["remaining_quantity"])
                cost_ok = (
                    None
                    if lot["original_cost"] is None
                    else Decimal(lot["original_cost"])
                    == Decimal(lot["allocated_cost"]) + Decimal(lot["remaining_cost"])
                )
                conservation.append(
                    {
                        **lot,
                        "quantity_conserved": quantity_ok,
                        "cost_conserved": cost_ok,
                    }
                )
        counts["events"] = counts["BUY"] + counts["SELL"] + counts["IPO"]
        for row in c.execute(
            "SELECT s.kind,r.payload FROM snapshots s JOIN snapshot_revisions r ON r.snapshot_id=s.id WHERE r.revision=(SELECT MAX(v.revision) FROM snapshot_revisions v WHERE v.snapshot_id=s.id)"
        ):
            if row["kind"] == "statement":
                counts["statements"] += 1
                counts["statement_holdings"] += len(
                    json.loads(row["payload"])["holdings"]
                )
            else:
                counts["account_snapshots"] += 1
        docs = document_inventory(c, db)
        observations = [
            dict(r) for r in c.execute("SELECT * FROM import_rows ORDER BY rowid")
        ]
        associations = []
        for row in observations:
            raw = json.loads(row["raw"])
            links = [
                dict(r)
                for r in c.execute(
                    "SELECT d.source_key,l.role FROM import_source_links l JOIN source_documents d ON d.id=l.document_id WHERE l.row_id=? ORDER BY l.association_index,d.source_key",
                    (row["id"],),
                )
            ]
            associations.append(
                {
                    "section": row["section"],
                    "ordinal": row["ordinal"],
                    "reference": raw.get("reference"),
                    "source_keys": [
                        link["role"] + ":" + link["source_key"] for link in links
                    ],
                    "raw_settlement_date": raw.get("settlement_date"),
                    "raw_original_settlement": raw.get(
                        "original_settlement_as_printed"
                    ),
                    "report_period": raw.get("statement_month", raw.get("month")),
                }
            )
        from . import import_reconciliation

        corrections = []
        registries = (
            ("EXECUTION", "executions", None),
            ("IPO", "ipo_records", None),
            ("OPENING_POSITION", "opening_positions", None),
            ("INCOME_CHARGE", "income_charge_records", None),
            ("STATEMENT", "snapshots", "statement"),
            ("ACCOUNT", "snapshots", "account"),
        )
        for kind, table, snapshot_kind in registries:
            query = (
                f"SELECT id FROM {table}"
                + (" WHERE kind=?" if snapshot_kind else "")
                + " ORDER BY rowid"
            )
            for fact in c.execute(query, (snapshot_kind,) if snapshot_kind else ()):
                current_record = import_reconciliation.current(c, kind, fact["id"])[
                    "record"
                ]
                for i, v in enumerate(
                    import_reconciliation.revisions(c, kind, fact["id"])
                ):
                    if i == 0:
                        continue
                    automated = c.execute(
                        "SELECT 1 FROM import_applied_revisions WHERE fact_kind=? AND fact_id=? AND revision=?",
                        (kind, fact["id"], i + 1),
                    ).fetchone()
                    corrections.append(
                        {
                            "kind": kind,
                            "reference": current_record.get("reference"),
                            "report_period": current_record.get("report_period"),
                            "revision": i + 1,
                            "action": v.get("action", "corrected"),
                            "basis": v["basis"],
                            "origin": "import" if automated else "manual",
                        }
                    )
        order_assumptions = [
            {
                "code": r["code"],
                "currency": r["currency"],
                "trade_date": r["trade_date"],
                "basis": r["basis"],
                "reset": bool(r["reset"]),
                "member_count": len(json.loads(r["members"])),
            }
            for r in c.execute(
                "SELECT o.*,s.code,s.currency FROM order_revisions o JOIN symbols s ON s.id=o.symbol_id ORDER BY o.sequence"
            )
        ]
        decisions = [
            json.loads(r[0])
            for r in c.execute("SELECT evidence FROM import_decisions ORDER BY rowid")
        ]
        source = {
            "observations": len(observations),
            "associations": sum(len(a["source_keys"]) for a in associations),
            "documents": len(docs),
            "available_documents": sum(
                d["current_status"] == "available" for d in docs
            ),
            "fact_associations": associations,
            "corrections": corrections,
            "conflict_decisions": [
                {
                    "section": d.get("section"),
                    "ordinal": d.get("ordinal"),
                    "fact_kind": d.get("fact_kind"),
                    "choice": d.get("resolution", {}).get("choice"),
                    "basis": d.get("resolution", {}).get("basis"),
                    "changed_fields": sorted(d.get("differences", {}).keys()),
                    "unresolved": d.get("unresolved"),
                }
                for d in decisions
                if d.get("outcome") == "Conflict"
            ],
            "order_assumptions": order_assumptions,
        }
        versions = []
        from . import import_reconciliation

        for kind, fact_id in dict.fromkeys(
            (r["fact_kind"], r["fact_id"])
            for r in observations
            if r["fact_kind"] != "STATEMENT_HOLDING"
        ):
            versions.append(
                {
                    "kind": kind,
                    "id": fact_id,
                    "current": import_reconciliation.current(c, kind, fact_id),
                    "versions": import_reconciliation.revisions(c, kind, fact_id),
                }
            )
        source["completed_facts"] = [
            {
                "kind": v["kind"],
                "reference": v["current"]["record"].get("reference"),
                "revision_count": len(v["versions"]),
                "trade_date": v["current"]["record"].get(
                    "trade_date", v["current"]["record"].get("event_date")
                ),
                "settlement_date": v["current"]["record"].get("settlement_date"),
                "report_period": v["current"]["record"].get("report_period"),
            }
            for v in versions
        ]
        source["raw_versions"] = len(observations)
        source["completed_versions"] = sum(len(v["versions"]) for v in versions)
        source["manual_correction_count"] = sum(
            r["origin"] == "manual" for r in corrections
        )
        return {
            "counts": counts,
            "money": money,
            "sources": source,
            "boundary": {},
            "documents": docs,
            "versions": versions,
            "decisions": decisions,
            "conservation": conservation,
            "effects": effects,
        }

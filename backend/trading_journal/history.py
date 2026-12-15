"""Versioned fact changes and order evidence behind the authoritative replay."""

import hashlib
import json
from datetime import UTC, date, datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/api/history", tags=["history"])


def encode(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def initialize(db):
    db.apply_migration(
        "005-history",
        """
        ALTER TABLE executions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE executions ADD COLUMN deleted_at TEXT;
        ALTER TABLE opening_positions ADD COLUMN deleted_at TEXT;
        ALTER TABLE opening_position_revisions ADD COLUMN action TEXT NOT NULL DEFAULT 'corrected';
        CREATE TABLE execution_revisions (
            record_id TEXT NOT NULL REFERENCES executions(id), revision INTEGER NOT NULL,
            payload TEXT NOT NULL, action TEXT NOT NULL, recorded_at TEXT NOT NULL,
            basis TEXT NOT NULL, PRIMARY KEY(record_id,revision)
        );
        CREATE TABLE fact_origins (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
            record_id TEXT NOT NULL, source_order INTEGER, metadata TEXT NOT NULL,
            UNIQUE(kind,record_id)
        );
        CREATE TABLE order_revisions (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT, symbol_id TEXT NOT NULL REFERENCES symbols(id),
            trade_date TEXT NOT NULL, members TEXT NOT NULL, basis TEXT NOT NULL,
            recorded_at TEXT NOT NULL, reset INTEGER NOT NULL
        );
    """,
    )
    with db.connect() as c:
        for row in c.execute("SELECT * FROM executions ORDER BY rowid").fetchall():
            if not c.execute(
                "SELECT 1 FROM execution_revisions WHERE record_id=?", (row["id"],)
            ).fetchone():
                audit_execution(
                    c,
                    row["id"],
                    "created",
                    "Legacy fact retained; original recorded time unavailable",
                    recorded_at="Not recorded (legacy)",
                )
        for kind, table in [
            ("OPENING_POSITION", "opening_positions"),
            ("IPO", "ipo_records"),
            ("EXECUTION", "executions"),
        ]:
            for row in c.execute(
                f"SELECT rowid AS original_row,* FROM {table} ORDER BY rowid"
            ).fetchall():
                origin(
                    c,
                    kind,
                    row["id"],
                    None,
                    {
                        "original_row": row["original_row"],
                        "order_basis": "Legacy source order; acquisition observation priority is assumed",
                    },
                )


def origin(c, kind, record_id, source_order=None, metadata=None):
    """Importer seam: call inside its transaction with original order and normalized provenance.

    Existing provenance is immutable; user ordering never rewrites these values.
    """
    c.execute(
        "INSERT OR IGNORE INTO fact_origins(kind,record_id,source_order,metadata) VALUES (?,?,?,?)",
        (
            kind,
            record_id,
            source_order,
            encode(
                metadata
                or {
                    "order_basis": "Manual entry order; actual intraday order unverified"
                }
            ),
        ),
    )


def execution_fact(c, record_id):
    row = c.execute(
        "SELECT e.*,s.code,s.name,s.market,s.currency,s.quote_mapping FROM executions e JOIN symbols s ON s.id=e.symbol_id WHERE e.id=?",
        (record_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Execution not found.")
    from .executions import BuyInput

    fields = BuyInput.model_fields
    fact = {k: row[k] for k in fields if k != "symbol"}
    fact["symbol"] = {
        k: row[k] for k in ("code", "name", "market", "currency", "quote_mapping")
    }
    fact["side"] = row["side"]
    fact["fees_complete"] = bool(row["fees_complete"])
    return dict(row), fact


def audit_execution(c, record_id, action, basis, recorded_at=None):
    row, fact = execution_fact(c, record_id)
    c.execute(
        "INSERT INTO execution_revisions VALUES (?,?,?,?,?,?)",
        (
            record_id,
            row["revision"],
            encode(fact),
            action,
            recorded_at or datetime.now(UTC).isoformat(),
            basis,
        ),
    )


def ordered_facts(c, currency, as_of=None):
    from .executions import decimal_text, effective_net
    from .ipos import projection_facts as ipos
    from .opening_positions import projection_facts as openings

    rows = [
        {
            **dict(r),
            "net_settlement": decimal_text(effective_net(r)),
            "kind": "EXECUTION",
        }
        for r in c.execute(
            """SELECT e.*,e.rowid AS statement_order,s.code,s.name,s.market,s.currency,s.quote_mapping FROM executions e JOIN symbols s ON s.id=e.symbol_id WHERE s.currency=? AND e.deleted_at IS NULL AND (? IS NULL OR e.trade_date<=?) ORDER BY e.rowid""",
            (currency, as_of, as_of),
        )
    ]
    rows += [{**r, "kind": "OPENING_POSITION"} for r in openings(c, currency, as_of)]
    rows += [{**r, "kind": "IPO"} for r in ipos(c, currency, as_of)]
    origins = {
        (r["kind"], r["record_id"]): dict(r)
        for r in c.execute("SELECT * FROM fact_origins")
    }
    days = {}
    for r in rows:
        r["fact_key"] = r["kind"] + ":" + r["id"]
        o = origins.get((r["kind"], r["id"]))
        r["origin"] = o
        r["original_order"] = (
            (
                o["source_order"] if o["source_order"] is not None else o["sequence"],
                o["sequence"],
            )
            if o
            else (r["statement_order"], 0)
        )
        days.setdefault((r["symbol_id"], r["trade_date"]), []).append(r)
    ordered = []
    groups = []
    for (symbol, day), facts in days.items():
        facts.sort(key=lambda r: r["original_order"])
        original = [r["fact_key"] for r in facts]
        timed = all(r["trade_time"] for r in facts)
        distinct = len({r["trade_time"] for r in facts}) == len(facts)
        mode = "Recorded times" if timed and distinct else "Order assumed"
        if timed:
            facts.sort(key=lambda r: (r["trade_time"], r["original_order"]))
        last = c.execute(
            "SELECT * FROM order_revisions WHERE symbol_id=? AND trade_date=? ORDER BY sequence DESC LIMIT 1",
            (symbol, day),
        ).fetchone()
        stale = False
        if last and not last["reset"]:
            members = json.loads(last["members"])
            if set(members) == set(original):
                rank = {k: i for i, k in enumerate(members)}
                facts.sort(key=lambda r: rank[r["fact_key"]])
                mode = "User specified order"
            else:
                stale = True
        for r in facts:
            r["order_status"] = mode
        groups.append(
            {
                "symbol_id": symbol,
                "code": facts[0]["code"],
                "currency": currency,
                "trade_date": day,
                "status": mode,
                "basis": last["basis"]
                if last
                else "Original source / entry order when time is missing; no time inferred",
                "stale_override": stale,
                "original": original,
                "members": [
                    {
                        "key": r["fact_key"],
                        "id": r["id"],
                        "kind": r["kind"],
                        "reference": r["reference"],
                        "side": r["side"],
                        "quantity": r["quantity"],
                        "trade_time": r["trade_time"],
                        "origin": r["origin"],
                    }
                    for r in facts
                ],
            }
        )
        ordered.extend(facts)
    ordered.sort(key=lambda r: r["trade_date"])
    from .company_actions import insert_actions

    ordered = insert_actions(c, ordered, currency, as_of)
    return ordered, sorted(groups, key=lambda g: (g["trade_date"], g["code"]))


class OrderInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    trade_date: date
    currency: Literal["HKD", "USD"]
    members: list[str]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["EXECUTION", "IPO", "OPENING_POSITION", "ORDER"]
    id: str
    action: Literal["corrected", "deleted", "restored", "ordered", "reset"]
    basis: str = Field(min_length=1, max_length=4000)
    record: dict = Field(default_factory=dict)
    expected_revision: int | None = None
    token: str | None = None
    confirmed: bool = False


def fingerprint(c):
    tables = [
        "symbols",
        "executions",
        "execution_revisions",
        "opening_positions",
        "opening_position_revisions",
        "ipo_records",
        "ipo_revisions",
        "fact_origins",
        "order_revisions",
        "company_actions",
    ]
    return hashlib.sha256(
        encode(
            {
                t: [dict(r) for r in c.execute(f"SELECT * FROM {t} ORDER BY rowid")]
                for t in tables
            }
        ).encode()
    ).hexdigest()


def change_token(c, change):
    return hashlib.sha256(
        (
            fingerprint(c) + encode(change.model_dump(exclude={"token", "confirmed"}))
        ).encode()
    ).hexdigest()


def apply_fact_change(c, change):
    """Apply validated candidate to this transaction; previews roll back the same path."""
    from .executions import BuyInput, resolve_symbol, validate_execution
    from .ipos import IpoInput
    from .ipos import find as find_ipo
    from .ipos import payload as ipo_payload
    from .opening_positions import (
        OpeningInput,
        append_revision,
    )
    from .opening_positions import (
        validate as validate_opening,
    )

    if not change.basis.strip():
        raise HTTPException(422, "Enter a change or recovery basis.")
    now = datetime.now(UTC).isoformat()
    if change.kind != "ORDER":
        current = next(
            (
                f
                for f in fact_records(c, None)
                if f["id"] == change.id and f["kind"] == change.kind
            ),
            None,
        )
        if not current:
            raise HTTPException(404, "Fact not found.")
        if change.expected_revision != current["revision"]:
            raise HTTPException(
                409,
                "This fact changed in another view. Refresh and review its latest version; your input is retained.",
            )
    if change.kind == "ORDER":
        order = OrderInput.model_validate(change.record)
        symbol = change.id
        day = order.trade_date.isoformat()
        currency = order.currency
        group = next(
            (
                g
                for g in ordered_facts(c, currency)[1]
                if g["symbol_id"] == symbol and g["trade_date"] == day
            ),
            None,
        )
        if not group:
            raise HTTPException(
                409, "The order group changed. Refresh and preview again."
            )
        members = order.members
        if (
            change.action not in ("ordered", "reset")
            or len(members) != len(group["original"])
            or set(members) != set(group["original"])
        ):
            raise HTTPException(
                422, "Order must contain every current fact exactly once."
            )
        c.execute(
            "INSERT INTO order_revisions(symbol_id,trade_date,members,basis,recorded_at,reset) VALUES (?,?,?,?,?,?)",
            (symbol, day, encode(members), change.basis, now, change.action == "reset"),
        )
        return
    if change.action not in ("corrected", "deleted", "restored"):
        raise HTTPException(422, "Invalid fact change.")
    if change.kind == "EXECUTION":
        row, _ = execution_fact(c, change.id)
        if change.action == "deleted":
            if row["deleted_at"]:
                raise HTTPException(409, "Fact already deleted.")
            c.execute(
                "UPDATE executions SET deleted_at=?,revision=revision+1 WHERE id=?",
                (now, change.id),
            )
        else:
            data = dict(change.record)
            side = data.pop("side", None)
            if side not in ("BUY", "SELL"):
                raise HTTPException(422, "Select BUY or SELL.")
            record = BuyInput.model_validate(data)
            validate_execution(record)
            symbol_id = resolve_symbol(c, record.symbol)
            fields = record.model_dump(mode="json", exclude={"symbol"})
            c.execute(
                "UPDATE executions SET "
                + ",".join(k + "=?" for k in fields)
                + ",symbol_id=?,side=?,revision=revision+1,deleted_at=NULL WHERE id=?",
                (*fields.values(), symbol_id, side, change.id),
            )
        audit_execution(c, change.id, change.action, change.basis)
    elif change.kind == "IPO":
        row = find_ipo(c, change.id)
        revision = row["revision"] + 1
        if change.action == "deleted":
            if row["deleted_at"]:
                raise HTTPException(409, "Fact already deleted.")
            saved = row["payload"]
            symbol = row["symbol_id"]
            currency = row["currency"]
        else:
            record = IpoInput.model_validate(change.record)
            symbol, saved = ipo_payload(record, c)
            currency = record.symbol.currency
        c.execute(
            "UPDATE ipo_records SET symbol_id=?,currency=?,payload=?,revision=?,updated_at=?,deleted_at=? WHERE id=?",
            (
                symbol,
                currency,
                saved,
                revision,
                now,
                now if change.action == "deleted" else None,
                change.id,
            ),
        )
        c.execute(
            "INSERT INTO ipo_revisions VALUES (?,?,?,?,?,?)",
            (change.id, revision, saved, change.action, now, change.basis),
        )
    else:
        row = c.execute(
            "SELECT * FROM opening_positions WHERE id=?", (change.id,)
        ).fetchone()
        if not row:
            raise HTTPException(404, "Opening not found.")
        if change.action == "deleted":
            if row["deleted_at"]:
                raise HTTPException(409, "Fact already deleted.")
            # Retain a complete revision carrying the deletion and recovery basis.
            latest = next(
                f
                for f in fact_records(c, None)
                if f["kind"] == "OPENING_POSITION" and f["id"] == change.id
            )
            record = OpeningInput.model_validate(latest["record"])
        else:
            record = OpeningInput.model_validate(change.record)
        validate_opening(record)
        symbol = c.execute(
            "SELECT * FROM symbols WHERE id=?", (row["symbol_id"],)
        ).fetchone()
        if any(
            symbol[k] != getattr(record.symbol, k)
            for k in ("code", "name", "market", "currency", "quote_mapping")
        ):
            raise HTTPException(409, "Opening security identity cannot change.")
        append_revision(c, change.id, record, change.basis, change.action)
        c.execute(
            "UPDATE opening_positions SET deleted_at=? WHERE id=?",
            (now if change.action == "deleted" else None, change.id),
        )


def fact_records(c, currency):
    result = []
    for row in c.execute(
        "SELECT e.id,s.currency FROM executions e JOIN symbols s ON s.id=e.symbol_id"
    ).fetchall():
        if currency and row["currency"] != currency:
            continue
        saved, fact = execution_fact(c, row["id"])
        result.append(
            {
                "kind": "EXECUTION",
                "id": row["id"],
                "revision": saved["revision"],
                "deleted_at": saved["deleted_at"],
                "record": fact,
            }
        )
    for row in c.execute("SELECT * FROM ipo_records").fetchall():
        if currency and row["currency"] != currency:
            continue
        result.append(
            {
                "kind": "IPO",
                "id": row["id"],
                "revision": row["revision"],
                "deleted_at": row["deleted_at"],
                "record": json.loads(row["payload"]),
            }
        )
    from .opening_positions import current_facts

    for cur in [currency] if currency else ["HKD", "USD"]:
        for row in current_facts(c, cur, include_deleted=True):
            from .opening_positions import OpeningInput

            fact = {k: row[k] for k in OpeningInput.model_fields if k != "symbol"}
            fact["symbol"] = {
                k: row[k]
                for k in ("code", "name", "market", "currency", "quote_mapping")
            }
            result.append(
                {
                    "kind": "OPENING_POSITION",
                    "id": row["opening_position_id"],
                    "revision": c.execute(
                        "SELECT COUNT(*) FROM opening_position_revisions WHERE opening_position_id=?",
                        (row["opening_position_id"],),
                    ).fetchone()[0],
                    "deleted_at": row["deleted_at"],
                    "record": fact,
                }
            )
    return result


@router.get("")
def list_history(request: Request, currency: Literal["HKD", "USD"] = "HKD"):
    with request.app.state.db.connect() as c:
        return {
            "facts": fact_records(c, currency),
            "groups": ordered_facts(c, currency)[1],
        }


@router.get("/{kind}/{record_id}")
def versions(kind: str, record_id: str, request: Request):
    with request.app.state.db.connect() as c:
        if kind == "ORDER":
            return [
                dict(r)
                for r in c.execute(
                    "SELECT * FROM order_revisions WHERE symbol_id=? ORDER BY sequence",
                    (record_id,),
                )
            ]
        if kind in ("EXECUTION", "IPO"):
            table = "execution_revisions" if kind == "EXECUTION" else "ipo_revisions"
            return [
                {**dict(r), "record": json.loads(r["payload"])}
                for r in c.execute(
                    f"SELECT * FROM {table} WHERE record_id=? ORDER BY revision",
                    (record_id,),
                )
            ]
        if kind != "OPENING_POSITION":
            raise HTTPException(404, "Fact kind not found.")
        current = next(
            (
                r
                for r in fact_records(c, None)
                if r["id"] == record_id and r["kind"] == kind
            ),
            None,
        )
        if not current:
            raise HTTPException(404, "Opening not found.")
        rows = c.execute(
            "SELECT * FROM opening_position_revisions WHERE opening_position_id=? ORDER BY rowid",
            (record_id,),
        ).fetchall()
        return [
            {
                "revision": i + 1,
                "action": r["action"],
                "basis": r["reason"],
                "recorded_at": r["recorded_at"],
                "record": {
                    k: r[k] if k != "symbol" else current["record"]["symbol"]
                    for k in current["record"]
                },
            }
            for i, r in enumerate(rows)
        ]


def projections(c):
    from .executions import project

    return {currency: project(c, currency) for currency in ["HKD", "USD"]}


@router.post("/preview")
def preview(change: Change, request: Request):
    from pydantic import ValidationError

    with request.app.state.db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        token = change_token(c, change)
        before = projections(c)
        c.execute("SAVEPOINT candidate")
        try:
            apply_fact_change(c, change)
            after = projections(c)
        except ValidationError as error:
            raise HTTPException(422, str(error))
        finally:
            c.execute("ROLLBACK TO candidate")
            c.execute("RELEASE candidate")
        changes = []
        for cur in ["HKD", "USD"]:
            for field in ["positions", "sales"]:
                old = {r["id"]: r for r in before[cur][field]}
                new = {r["id"]: r for r in after[cur][field]}
                for key in old.keys() | new.keys():
                    if old.get(key) != new.get(key):
                        changes.append(
                            {
                                "currency": cur,
                                "type": field,
                                "id": key,
                                "before": old.get(key),
                                "after": new.get(key),
                            }
                        )
        facts = fact_records(c, None)
        target = next(
            (r for r in facts if r["id"] == change.id and r["kind"] == change.kind),
            None,
        )
        dates = [
            r.get("trade_date") or r.get("event_date") or r.get("observation_date")
            for r in [target["record"] if target else {}, change.record]
        ]
        from_date = (
            min(d for d in dates if d)
            if any(dates)
            else change.record.get("trade_date")
        )

        def identity(record):
            symbol = record.get("symbol", {})
            return tuple(symbol.get(k) for k in ("code", "market", "currency"))

        identities = {
            identity(r)
            for r in [target["record"] if target else {}, change.record]
            if "symbol" in r
        }
        if change.kind == "ORDER":
            group = next(
                (
                    g
                    for g in ordered_facts(c, change.record["currency"])[1]
                    if g["symbol_id"] == change.id
                    and g["trade_date"] == change.record["trade_date"]
                ),
                None,
            )
            if group:
                for f in facts:
                    if any(
                        m["id"] == f["id"] and m["kind"] == f["kind"]
                        for m in group["members"]
                    ):
                        identities.add(identity(f["record"]))
        affected = []
        for f in facts:
            day = (
                f["record"].get("trade_date")
                or f["record"].get("event_date")
                or f["record"].get("observation_date")
            )
            if identity(f["record"]) in identities and (
                not from_date or day >= from_date
            ):
                affected.append({k: f[k] for k in ("kind", "id", "record")})
        end_dates = [
            r["record"].get("trade_date")
            or r["record"].get("event_date")
            or r["record"].get("observation_date")
            for r in affected
        ] + [d for d in dates if d]
        return {
            "token": token,
            "from_date": from_date,
            "through_date": max(end_dates) if end_dates else from_date,
            "changes": changes,
            "after": after,
            "affected_records": affected,
        }


@router.post("/apply")
def apply(change: Change, request: Request):
    from pydantic import ValidationError

    with request.app.state.db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        if not change.token or change.token != change_token(c, change):
            raise HTTPException(
                409,
                "History changed since this preview. Review a fresh preview before applying; your input is retained.",
            )
        if change.action == "deleted" and not change.confirmed:
            raise HTTPException(422, "Confirm deletion after reviewing the impact.")
        try:
            apply_fact_change(c, change)
        except ValidationError as error:
            raise HTTPException(422, str(error))
        projections(c)
    return {"id": change.id, "saved": True}

"""Fixed historical profile intake. Raw evidence is independent of mutable facts.

Each observed source version is immutable. Stable facts are reconciled using shared
transactional writers and explicit reviewed decisions for conflicts.
"""

import base64
import binascii
import hashlib
import json
import os
import shutil
import stat
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import executions, income_charges, ipos, opening_positions, snapshots
from . import import_reconciliation as reconciliation

router = APIRouter(prefix="/api/imports", tags=["historical intake"])
PROFILE = "structured-history-v1"
SECTIONS = (
    "statements",
    "trades",
    "positions",
    "income_and_charges",
    "account_snapshots",
)
CATEGORIES = {
    "Brokerage fee rebate": "rebate",
    "Custody or monthly fee": "account_charge",
    "Cash dividend": "dividend",
    "Dividend with option": "dividend",
    "Paid benefits": "dividend",
}
SAFE_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".json": "application/json",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def sync_directory(path):
    """Make source filenames durable before committing their database references."""
    descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


class Intake(BaseModel):
    model_config = ConfigDict(extra="forbid")
    raw_base64: str = Field(max_length=45000000)
    source_roots: list[str] = Field(default_factory=list, max_length=20)
    # Explicit per-security market choices, not name/code heuristics or quote mappings.
    markets: dict[str, str] = Field(default_factory=dict)
    reporting_currency: str = ""
    mapping_evidence: str = Field(default="", max_length=2000)
    opening_positions: list[dict] = Field(default_factory=list, max_length=100)
    token: str | None = None
    reviewed: bool = False
    resolutions: dict[str, dict[str, str]] = Field(default_factory=dict)


def initialize(db):
    db.apply_migration(
        "009-structured-intake",
        """
        CREATE TABLE import_batches (
            id TEXT PRIMARY KEY, profile TEXT NOT NULL, imported_at TEXT NOT NULL,
            master_sha256 TEXT NOT NULL UNIQUE, raw_base64 TEXT NOT NULL,
            manifest TEXT NOT NULL, choices TEXT NOT NULL, counts TEXT NOT NULL
        );
        CREATE TABLE import_rows (
            id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES import_batches(id),
            section TEXT NOT NULL, ordinal INTEGER NOT NULL, fact_kind TEXT NOT NULL,
            fact_id TEXT NOT NULL, raw TEXT NOT NULL, gaps TEXT NOT NULL,
            UNIQUE(batch_id,section,ordinal)
        );
        CREATE TABLE source_documents (
            id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES import_batches(id),
            source_key TEXT NOT NULL, role TEXT NOT NULL, source_ordinal INTEGER NOT NULL,
            filename TEXT NOT NULL, original_path TEXT, relative_path TEXT,
            sha256 TEXT, size INTEGER, media_type TEXT NOT NULL,
            status TEXT NOT NULL, reason TEXT NOT NULL
        );
        CREATE TABLE import_source_links (
            row_id TEXT NOT NULL REFERENCES import_rows(id),
            document_id TEXT NOT NULL REFERENCES source_documents(id),
            role TEXT NOT NULL, association_index INTEGER NOT NULL,
            PRIMARY KEY(row_id,document_id,role)
        );
    """,
    )
    db.apply_migration(
        "010-import-observations",
        """
        CREATE TABLE import_batches_next (
            id TEXT PRIMARY KEY, profile TEXT NOT NULL, imported_at TEXT NOT NULL,
            master_sha256 TEXT NOT NULL, raw_base64 TEXT NOT NULL,
            manifest TEXT NOT NULL, choices TEXT NOT NULL, counts TEXT NOT NULL
        );
        CREATE TABLE import_rows_next (
            id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES import_batches_next(id),
            section TEXT NOT NULL, ordinal INTEGER NOT NULL, fact_kind TEXT NOT NULL,
            fact_id TEXT NOT NULL, raw TEXT NOT NULL, gaps TEXT NOT NULL,
            UNIQUE(batch_id,section,ordinal)
        );
        CREATE TABLE source_documents_next (
            id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES import_batches_next(id),
            source_key TEXT NOT NULL, role TEXT NOT NULL, source_ordinal INTEGER NOT NULL,
            filename TEXT NOT NULL, original_path TEXT, relative_path TEXT,
            sha256 TEXT, size INTEGER, media_type TEXT NOT NULL,
            status TEXT NOT NULL, reason TEXT NOT NULL
        );
        CREATE TABLE import_source_links_next (
            row_id TEXT NOT NULL REFERENCES import_rows_next(id),
            document_id TEXT NOT NULL REFERENCES source_documents_next(id),
            role TEXT NOT NULL, association_index INTEGER NOT NULL,
            PRIMARY KEY(row_id,document_id,role)
        );
        INSERT INTO import_batches_next SELECT * FROM import_batches;
        INSERT INTO import_rows_next SELECT * FROM import_rows;
        INSERT INTO source_documents_next SELECT * FROM source_documents;
        INSERT INTO import_source_links_next SELECT * FROM import_source_links;
        DROP TABLE import_source_links;
        DROP TABLE import_rows;
        DROP TABLE source_documents;
        DROP TABLE import_batches;
        ALTER TABLE import_batches_next RENAME TO import_batches;
        ALTER TABLE import_rows_next RENAME TO import_rows;
        ALTER TABLE source_documents_next RENAME TO source_documents;
        ALTER TABLE import_source_links_next RENAME TO import_source_links;
        CREATE TABLE import_decisions (
            row_id TEXT PRIMARY KEY REFERENCES import_rows(id), evidence TEXT NOT NULL
        );
        """,
    )
    db.apply_migration(
        "010-import-applied-revisions",
        """
        CREATE TABLE import_applied_revisions (
            fact_kind TEXT NOT NULL, fact_id TEXT NOT NULL, revision INTEGER NOT NULL,
            PRIMARY KEY(fact_kind,fact_id,revision)
        );
        INSERT OR IGNORE INTO import_applied_revisions
        SELECT fact_kind,fact_id,1 FROM import_rows WHERE fact_kind != 'STATEMENT_HOLDING';
        """,
    )
    # Recovery only touches directories bearing our exact generated ownership marker.
    # Other source directories, existing attachments and committed batches are untouched.
    root = db.path.parent / "sources"
    if root.is_dir() and not root.is_symlink():
        with db.connect() as c:
            committed = {r[0] for r in c.execute("SELECT id FROM import_batches")}
        try:
            children = list(root.iterdir())
        except OSError:
            return
        for child in children:
            owner = child.name.removeprefix(".staging-")
            try:
                if (
                    str(UUID(owner)) != owner
                    or owner in committed
                    or child.is_symlink()
                    or not child.is_dir()
                ):
                    continue
                marker = child / ".intake-owned"
                if (
                    marker.is_file()
                    and not marker.is_symlink()
                    and marker.read_text() == owner
                ):
                    shutil.rmtree(child)
            except (ValueError, OSError):
                continue


def parse(record):
    try:
        raw = base64.b64decode(record.raw_base64, validate=True)
        if len(raw) > 32 * 1024 * 1024:
            raise ValueError()
        master = json.loads(raw.decode("utf-8-sig"))
        if not isinstance(master, dict):
            raise TypeError()
        if not isinstance(master.get("sources"), dict):
            raise TypeError()
        for section in SECTIONS:
            if not isinstance(master.get(section), list) or not all(
                isinstance(v, dict) for v in master[section]
            ):
                raise ValueError()
        if not isinstance(master.get("supplemental_sources", {}), dict):
            raise TypeError()
    except (TypeError, ValueError, UnicodeError, binascii.Error):
        raise HTTPException(
            422,
            "Choose a UTF-8 structured history JSON with sources and all five record arrays.",
        )
    return raw, master


def key(row):
    return f"{row['security_id']}|{row['currency']}"


def identities(master, openings):
    result = {}
    for section in ("trades", "positions"):
        for row in master[section]:
            if not isinstance(row.get("security_id"), str):
                raise HTTPException(
                    422, "Security IDs must be text to preserve leading zeros."
                )
            k = key(row)
            result.setdefault(
                k,
                {
                    "key": k,
                    "code": row["security_id"],
                    "currency": row["currency"],
                    "name": row["description_as_printed"],
                },
            )
    for row in openings:
        symbol = row.get("symbol", {})
        k = f"{symbol.get('code')}|{symbol.get('currency')}"
        result.setdefault(
            k,
            {
                "key": k,
                "code": symbol.get("code"),
                "currency": symbol.get("currency"),
                "name": symbol.get("name"),
            },
        )
    return list(result.values())


def source_components(value, sources):
    if value is None or value == "":
        return []
    if not isinstance(value, str):
        raise HTTPException(422, "Source IDs must be text.")
    parts = [s.strip() for s in value.split(" + ")]
    if not all(s and s in sources for s in parts):
        raise HTTPException(
            422,
            "An original source reference does not resolve to the source dictionary.",
        )
    return parts


def inspect_file(path_text, roots):
    """Only read files explicitly authorized beneath chosen roots, never follow final symlinks."""
    path = Path(path_text)
    media = SAFE_TYPES.get(path.suffix.lower())
    base = {
        "filename": path.name,
        "original_path": str(path),
        "media_type": media or "application/octet-stream",
        "sha256": None,
        "size": None,
        "status": "unavailable",
        "reason": "Original not in an authorized source directory.",
    }
    if not path.is_absolute() or not any(
        path.resolve().is_relative_to(root) for root in roots
    ):
        return base, None
    if not media:
        return {
            **base,
            "reason": "Unsupported source type; original reference retained.",
        }, None
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > 50 * 1024 * 1024:
                return {
                    **base,
                    "reason": "Original is not a regular source file within the 50 MiB limit.",
                }, None
            content = file.read(50 * 1024 * 1024 + 1)
            if len(content) > 50 * 1024 * 1024:
                raise OSError()
    except OSError:
        return {
            **base,
            "reason": "Original missing, unreadable or symlink; reference retained.",
        }, None
    return {
        **base,
        "sha256": digest(content),
        "size": len(content),
        "status": "available",
        "reason": "Original bytes ready for durable local copy.",
    }, content


def inventory(master, record, raw):
    roots = []
    for value in record.source_roots:
        path = Path(value).expanduser().resolve()
        if not path.is_absolute() or path == Path("/") or not path.is_dir():
            raise HTTPException(
                422,
                "Authorize existing source directories; the filesystem root is not allowed.",
            )
        roots.append(path)
    sources = master["sources"]
    extra = master.get("supplemental_sources", {})
    if any(k not in sources for k in extra):
        raise HTTPException(
            422, "Supplemental sources must refer to primary source IDs."
        )
    docs, contents = [], []
    for source_key, value in sources.items():
        if not isinstance(value, str) or not isinstance(
            extra.get(source_key, []), list
        ):
            raise HTTPException(
                422, "Source dictionaries require paths and supplemental path lists."
            )
        for ordinal, path in enumerate([value, *extra.get(source_key, [])]):
            if not isinstance(path, str):
                raise HTTPException(422, "Every supplemental source path must be text.")
            info, content = inspect_file(path, roots)
            docs.append(
                {
                    **info,
                    "source_key": source_key,
                    "role": "primary" if ordinal == 0 else "supplemental",
                    "source_ordinal": ordinal,
                }
            )
            contents.append(content)
    # Workbook bytes are optional provenance, never statement images or editable output.
    excel = master.get("excel_status", {})
    if isinstance(excel, dict):
        for field in ("workbook", "path"):
            value = excel.get(field)
            if isinstance(value, str) and Path(value).suffix.lower() == ".xlsx":
                info, content = inspect_file(value, roots)
                docs.append(
                    {
                        **info,
                        "source_key": "@workbook",
                        "role": "workbook-provenance",
                        "source_ordinal": 0,
                    }
                )
                contents.append(content)
                break
    docs.append(
        {
            "filename": "original-history.json",
            "original_path": None,
            "media_type": "application/json",
            "sha256": digest(raw),
            "size": len(raw),
            "status": "available",
            "reason": "Original uploaded JSON bytes.",
            "source_key": "@master",
            "role": "master",
            "source_ordinal": 0,
        }
    )
    contents.append(raw)
    if sum(len(v) for v in contents if v is not None) > 500 * 1024 * 1024:
        raise HTTPException(
            422, "Source bundle exceeds 500 MiB; use a smaller authorized bundle."
        )
    return docs, contents


def counts(master, record):
    trades = master["trades"]
    return {
        "Statements": len(master["statements"]),
        "Securities events": len(trades),
        "BUY": sum(r.get("side") == "BUY" for r in trades),
        "SELL": sum(r.get("side") == "SELL" for r in trades),
        "IPO": sum(r.get("side") == "IPO" for r in trades),
        "Statement positions": len(master["positions"]),
        "Income and charges": len(master["income_and_charges"]),
        "Account snapshots": len(master["account_snapshots"]),
        "Opening estimates (separate)": len(record.opening_positions),
    }


def notes(value):
    if value is None:
        return ""
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)


def gaps(section, row):
    fields = {
        "trades": (
            "trade_time",
            "timezone",
            "unit_price",
            "settlement_amount",
            "settlement_date",
            "reference",
        ),
        "statements": ("start_date", "end_date", "hkd_per_usd"),
        "positions": ("market_unit_price", "reported_market_value"),
        "income_and_charges": ("date", "income_amount", "charge_amount", "reference"),
    }.get(section, ())
    result = []
    for field in fields:
        if field not in row:
            result.append({"field": field, "state": "absent"})
        elif row[field] is None:
            result.append({"field": field, "state": "null"})
        elif row[field] == "":
            result.append({"field": field, "state": "empty"})
    if section == "trades" and row.get("side") in ("BUY", "SELL"):
        result.append(
            {
                "field": "fees",
                "state": "undisclosed; net settlement authoritative when supplied",
            }
        )
    return result


def normalize(c, master, record, master_hash, batch_id=None):
    """Normalize and validate using the same initial writers as manual entry, one transaction."""
    identity = identities(master, record.opening_positions)
    symbols = {}
    if (
        record.reporting_currency not in ("HKD", "USD")
        or not record.mapping_evidence.strip()
    ):
        raise HTTPException(
            422,
            "Choose snapshot reporting currency and record the evidence for your mapping choices.",
        )
    for item in identity:
        if record.markets.get(item["key"]) not in ("HK", "US"):
            raise HTTPException(
                422, "Choose an explicit market for every original security."
            )
        symbol = executions.SymbolInput(
            code=item["code"],
            name=item["name"],
            currency=item["currency"],
            market=record.markets[item["key"]],
        )
        # Explicit identity reuse: preserve saved metadata and every raw printed description.
        saved = c.execute(
            "SELECT * FROM symbols WHERE code=? AND market=? AND currency=?",
            (symbol.code, symbol.market, symbol.currency),
        ).fetchone()
        if saved:
            symbol = executions.SymbolInput(
                **{
                    k: saved[k]
                    for k in ("code", "name", "market", "currency", "quote_mapping")
                }
            )
        sid = executions.resolve_symbol(c, symbol)
        symbols[item["key"]] = (symbol, sid)
    months = [r.get("month") for r in master["statements"]]
    if any(not isinstance(v, str) or not v for v in months) or len(set(months)) != len(
        months
    ):
        raise HTTPException(
            422,
            "Statement months must be present and unique; ambiguous grouping needs review.",
        )
    for section in ("trades", "positions", "income_and_charges"):
        if any(row.get("statement_month") not in months for row in master[section]):
            raise HTTPException(
                422, "A source row has no matching original statement month."
            )
    result = []
    review = reconciliation.Reconciler(c, record, master_hash, CATEGORIES)

    def persist(section, ordinal, raw, kind, fact, create, side=None):
        # Validate every incoming observation, including candidates the user may keep.
        if kind == "EXECUTION":
            executions.validate_execution(fact)
        elif kind == "IPO":
            ipos.payload(fact, c)
        elif kind == "OPENING_POSITION":
            opening_positions.validate(fact)
        elif kind == "INCOME_CHARGE":
            income_charges.saved_payload(fact, c)
        elif kind == "STATEMENT":
            snapshots.validate_symbols(c, fact)
        value = fact.model_dump(mode="json")
        if side:
            value["side"] = side
        return review.save(section, ordinal, raw, kind, value, create)

    def retain(section, ordinal, row, kind, fact_id, associations=None):
        # Keep row identity separate from application identity and original array index.
        associations = (
            associations
            if associations is not None
            else [
                (row.get("source_id"), "primary"),
                (row.get("continuation_source_id"), "continuation"),
            ]
        )
        links = []
        for value, role in associations:
            for component in source_components(value, master["sources"]):
                links.append(
                    {
                        "source_key": component,
                        "role": role,
                        "association_index": len(links),
                    }
                )
        missing = gaps(section, row)
        if section == "statements" and not links:
            missing.append(
                {
                    "field": "original statement pages",
                    "state": "no explicitly related original; master context only",
                }
            )
        result.append(
            {
                "id": str(uuid4()),
                "section": section,
                "ordinal": ordinal,
                "fact_kind": kind,
                "fact_id": fact_id,
                "raw": row,
                "gaps": missing,
                "links": links,
            }
        )
        review.annotate(result[-1])

    for ordinal, raw in enumerate(record.opening_positions):
        row = dict(raw)
        if "source_order" in row and type(row["source_order"]) is not int:
            raise HTTPException(
                422, "Opening source_order must be an integer original-order locator."
            )
        value = {k: v for k, v in row.items() if k not in ("source_id", "source_order")}
        symbol_key = f"{value['symbol']['code']}|{value['symbol']['currency']}"
        value["symbol"] = symbols[symbol_key][0]
        opening = opening_positions.OpeningInput.model_validate(value)
        metadata = {
            "profile": PROFILE,
            "batch_id": batch_id,
            "section": "opening_positions",
            "ordinal": ordinal,
            "order_basis": "Supplied opening observation; actual acquisition date remains independent",
        }
        saved = persist(
            "opening_positions",
            ordinal,
            raw,
            "OPENING_POSITION",
            opening,
            lambda opening=opening, row=row, ordinal=ordinal, metadata=metadata: (
                opening_positions.create_opening(
                    c,
                    opening,
                    basis="Structured intake opening estimate; "
                    + record.mapping_evidence,
                    source_order=row.get(
                        "source_order", ordinal - len(record.opening_positions)
                    ),
                    metadata=metadata,
                )
            ),
        )
        retain("opening_positions", ordinal, raw, "OPENING_POSITION", saved["id"])
    for ordinal, row in enumerate(master["trades"]):
        symbol = symbols[key(row)][0]
        common = {
            "symbol": symbol,
            "quantity": str(row["quantity"]),
            "reference": row.get("reference") or "",
            "report_period": row["statement_month"],
        }
        metadata = {
            "profile": PROFILE,
            "batch_id": batch_id,
            "section": "trades",
            "ordinal": ordinal,
            "source_id": row.get("source_id"),
            "order_basis": "Original structured array order; actual printed/intraday order unverified",
        }
        if row.get("side") == "IPO":
            fact = ipos.IpoInput(
                **common,
                event_date=row["trade_date"],
                total_cost=row.get("settlement_amount"),
                actual_acquisition_date=row.get("actual_acquisition_date"),
                source="Original structured intake evidence; source links retained separately",
            )
            saved = persist(
                "trades",
                ordinal,
                row,
                "IPO",
                fact,
                lambda fact=fact, ordinal=ordinal, metadata=metadata: ipos.create_ipo(
                    c,
                    fact,
                    basis="Structured intake",
                    source_order=ordinal,
                    metadata=metadata,
                ),
            )
            kind = "IPO"
        elif row.get("side") in ("BUY", "SELL"):
            fact = executions.BuyInput(
                **common,
                trade_date=row["trade_date"],
                price=row.get("unit_price"),
                net_settlement=row.get("settlement_amount"),
                trade_time=row.get("trade_time"),
                timezone=row.get("timezone"),
                settlement_date=row.get("settlement_date"),
                fee_status="undisclosed",
                fee_amount=None,
                fees_complete=False,
            )
            saved = persist(
                "trades",
                ordinal,
                row,
                "EXECUTION",
                fact,
                lambda fact=fact, row=row, ordinal=ordinal, metadata=metadata: (
                    executions.create_execution(
                        c,
                        fact,
                        row["side"],
                        basis="Structured intake",
                        source_order=ordinal,
                        metadata=metadata,
                    )
                ),
                side=row["side"],
            )
            kind = "EXECUTION"
        else:
            raise HTTPException(
                422,
                "The fixed trade profile supports BUY, SELL and IPO only. Unsupported original rows are never silently discarded.",
            )
        retain("trades", ordinal, row, kind, saved["id"])
    for ordinal, row in enumerate(master["income_and_charges"]):
        if row.get("category") not in CATEGORIES:
            raise HTTPException(
                422,
                "An income/charge category has no documented profile translation; review its source before intake.",
            )
        linked = symbols.get(key(row)) if row.get("security_id") else None
        fact = income_charges.RecordInput(
            category=CATEGORIES[row["category"]],
            event_date=row.get("date"),
            currency=row["currency"],
            income_amount=row.get("income_amount"),
            charge_amount=row.get("charge_amount"),
            reference=row.get("reference") or "",
            symbol_id=linked[1] if linked else None,
            description=row.get("description_as_printed", ""),
            report_period=row["statement_month"],
            notes=notes(row.get("notes")),
        )
        saved = persist(
            "income_and_charges",
            ordinal,
            row,
            "INCOME_CHARGE",
            fact,
            lambda fact=fact: income_charges.create_income(
                c, fact, basis="Structured intake; original category retained"
            ),
        )
        retain("income_and_charges", ordinal, row, "INCOME_CHARGE", saved["id"])
    for ordinal, row in enumerate(master["statements"]):
        holdings, holding_rows = [], []
        for index, holding in enumerate(master["positions"]):
            if holding["statement_month"] != row["month"]:
                continue
            symbol, sid = symbols[key(holding)]
            holdings.append(
                snapshots.Holding(
                    symbol_id=sid,
                    code=holding["security_id"],
                    description_as_printed=holding["description_as_printed"],
                    market=symbol.market,
                    currency=holding["currency"],
                    opening_quantity=str(holding["opening_quantity"])
                    if holding.get("opening_quantity") is not None
                    else None,
                    closing_quantity=str(holding["closing_quantity"])
                    if holding.get("closing_quantity") is not None
                    else None,
                    market_unit_price=holding.get("market_unit_price"),
                    reported_market_value=holding.get("reported_market_value"),
                )
            )
            holding_rows.append((index, holding))
        fact = snapshots.Statement(
            reporting_currency=record.reporting_currency,
            report_period=row["month"],
            start_date=row.get("start_date"),
            end_date=row.get("end_date"),
            period_basis=row.get("period_basis"),
            quantity_basis="unspecified",
            hkd_per_usd=row.get("hkd_per_usd"),
            holdings=holdings,
            reported_portfolio_values=[
                snapshots.ReportedAmount(currency=k, amount=v)
                for k, v in row.get("reported_portfolio_values", {}).items()
            ],
            notes=notes(row.get("notes")),
        )
        saved = persist(
            "statements",
            ordinal,
            row,
            "STATEMENT",
            fact,
            lambda fact=fact: snapshots.save_connection(
                c,
                "statement",
                snapshots.StatementRecord(
                    fact=fact,
                    basis="Structured intake; quantity basis unspecified; "
                    + record.mapping_evidence,
                ),
            ),
        )
        associations = [(row.get("source_id"), "primary")]
        for section in ("trades", "positions", "income_and_charges"):
            for related in master[section]:
                if related["statement_month"] == row["month"]:
                    associations.extend(
                        [
                            (related.get("source_id"), "related-month-row"),
                            (related.get("continuation_source_id"), "continuation"),
                        ]
                    )
        retain("statements", ordinal, row, "STATEMENT", saved["id"], associations)
        for index, holding in holding_rows:
            retain("positions", index, holding, "STATEMENT_HOLDING", saved["id"])
    for ordinal, row in enumerate(master["account_snapshots"]):
        # Named reported subtotals and derived combination remain visibly labeled raw facts;
        # none is promoted to an ambiguous/unlabeled reported aggregate.
        fact = snapshots.Account(
            reporting_currency=record.reporting_currency,
            as_of_date=row["as_of_date"],
            date_basis=row["date_basis"],
            components=[
                snapshots.Component.model_validate(v) for v in row.get("components", [])
            ],
            notes=notes(row.get("notes")),
        )
        saved = persist(
            "account_snapshots",
            ordinal,
            row,
            "ACCOUNT",
            fact,
            lambda fact=fact: snapshots.save_connection(
                c,
                "account",
                snapshots.AccountRecord(
                    fact=fact,
                    basis="Structured intake; named totals retained in original metadata; "
                    + record.mapping_evidence,
                ),
            ),
        )
        retain("account_snapshots", ordinal, row, "ACCOUNT", saved["id"])
    # A saved anomaly is retained and suspended by the one authoritative replay.
    for currency in ("HKD", "USD"):
        executions.project(c, currency)
    return result


def prepare(record, db, validate=False):
    raw, master = parse(record)
    state = None
    try:
        identity = identities(master, record.opening_positions)
        docs, contents = inventory(master, record, raw)
        rows = []
        if validate:
            with db.connect() as c:
                c.execute("BEGIN IMMEDIATE")
                state = reconciliation.fingerprint(c)
                c.execute("SAVEPOINT intake_validation")
                try:
                    rows = normalize(c, master, record, digest(raw))
                finally:
                    c.execute("ROLLBACK TO intake_validation")
                    c.execute("RELEASE intake_validation")
    except ValidationError as error:
        fields = ", ".join(".".join(map(str, e["loc"])) for e in error.errors())
        raise HTTPException(
            422, "Structured input validation failed. Review fields: " + fields
        )
    except (KeyError, TypeError, ValueError):
        raise HTTPException(
            422,
            "A structured row is incomplete or has an unsupported field shape. Review the fixed profile and original JSON.",
        )
    choices = {
        "authorized_source_roots": record.source_roots,
        "markets": record.markets,
        "reporting_currency": record.reporting_currency,
        "mapping_evidence": record.mapping_evidence,
        "opening_positions": record.opening_positions,
        "resolutions": record.resolutions,
    }
    if state is None:
        with db.connect() as c:
            state = reconciliation.fingerprint(c)
    token = intake_token(raw, choices, docs, state)
    return raw, master, identity, docs, contents, rows, choices, token


def intake_token(raw, choices, docs, state):
    return digest(
        encode(
            {
                "master": digest(raw),
                "choices": choices,
                "documents": docs,
                "journal": state,
            }
        ).encode()
    )


@router.post("/inspect")
def inspect(record: Intake, request: Request):
    _, master, identity, docs, _, _, _, _ = prepare(record, request.app.state.db)
    return {
        "profile": PROFILE,
        "identities": identity,
        "counts": counts(master, record),
        "documents": docs,
    }


@router.post("/preview")
def preview(record: Intake, request: Request):
    _, master, _, docs, _, rows, choices, token = prepare(
        record, request.app.state.db, True
    )
    return {
        "profile": PROFILE,
        "counts": counts(master, record),
        "documents": docs,
        "rows": rows,
        "report": reconciliation.report(rows),
        "choices": choices,
        "token": token,
        "warning": "Original array order is an assumption. Missing pages and unknown values remain gaps. Stored extraction verified flags are not migration signoff. No independent baseline has been signed off.",
    }


@router.post("/commit", status_code=201)
def commit(record: Intake, request: Request):
    if not record.reviewed or not record.token:
        raise HTTPException(
            422,
            "Preview and acknowledge source availability and mapping choices before importing.",
        )
    raw, master, _, docs, contents, _, choices, token = prepare(
        record, request.app.state.db, True
    )
    if token != record.token:
        raise HTTPException(
            409,
            "Input, mapping or source availability changed. Preview the current input again.",
        )
    batch_id, now = str(uuid4()), datetime.now(UTC).isoformat()
    data_dir = request.app.state.db.path.parent
    source_root = data_dir / "sources"
    stage = source_root / (".staging-" + batch_id)
    final = source_root / batch_id
    try:
        if source_root.is_symlink():
            raise OSError("Unsafe source storage directory")
        source_root.mkdir(mode=0o700, exist_ok=True)
        os.chmod(source_root, 0o700)
        stage.mkdir(mode=0o700)
        marker = stage / ".intake-owned"
        with marker.open("x") as file:
            os.chmod(marker, 0o600)
            file.write(batch_id)
            file.flush()
            os.fsync(file.fileno())
        for doc, content in zip(docs, contents):
            doc["id"] = str(uuid4())
            doc["relative_path"] = None
            if content is not None:
                path = stage / doc["id"]
                with path.open("xb") as file:
                    os.chmod(path, 0o600)
                    file.write(content)
                    file.flush()
                    os.fsync(file.fileno())
                if digest(path.read_bytes()) != doc["sha256"]:
                    raise OSError("Source verification failed")
                doc["relative_path"] = f"sources/{batch_id}/{doc['id']}"
                doc["reason"] = (
                    "Durable local copy verified; original import provenance retained."
                )
        with request.app.state.db.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            # Recheck under the same immediate transaction as the actual mutation.
            # Copying changes only the display reason; token inventory retains original reasons.
            fresh_docs, _ = inventory(master, record, raw)
            if (
                intake_token(raw, choices, fresh_docs, reconciliation.fingerprint(c))
                != record.token
            ):
                raise HTTPException(
                    409,
                    "Journal, input or source availability changed. Preview the current input again.",
                )
            rows = normalize(c, master, record, digest(raw), batch_id)
            if any(r.get("unresolved") for r in rows):
                raise HTTPException(
                    422,
                    "Resolve every conflict or suspected duplicate with a choice and basis, then preview again.",
                )
            c.execute(
                "INSERT INTO import_batches VALUES (?,?,?,?,?,?,?,?)",
                (
                    batch_id,
                    PROFILE,
                    now,
                    digest(raw),
                    record.raw_base64,
                    encode(master),
                    encode(choices),
                    encode({**counts(master, record), **reconciliation.report(rows)}),
                ),
            )
            for doc in docs:
                c.execute(
                    "INSERT INTO source_documents VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        doc["id"],
                        batch_id,
                        doc["source_key"],
                        doc["role"],
                        doc["source_ordinal"],
                        doc["filename"],
                        doc["original_path"],
                        doc["relative_path"],
                        doc["sha256"],
                        doc["size"],
                        doc["media_type"],
                        doc["status"],
                        doc["reason"],
                    ),
                )
            for row in rows:
                c.execute(
                    "INSERT INTO import_rows VALUES (?,?,?,?,?,?,?,?)",
                    (
                        row["id"],
                        batch_id,
                        row["section"],
                        row["ordinal"],
                        row["fact_kind"],
                        row["fact_id"],
                        encode(row["raw"]),
                        encode(row["gaps"]),
                    ),
                )
                c.execute(
                    "INSERT INTO import_decisions VALUES (?,?)",
                    (
                        row["id"],
                        encode(
                            {
                                k: v
                                for k, v in row.items()
                                if k not in ("raw", "gaps", "links")
                            }
                        ),
                    ),
                )
                # Every row also retains its exact original master version.
                linked = [(docs[-1], "master-context", 0)]
                for link in row["links"]:
                    for doc in docs:
                        if doc["source_key"] == link["source_key"]:
                            role = link["role"] + (
                                "/supplemental" if doc["role"] == "supplemental" else ""
                            )
                            linked.append((doc, role, link["association_index"]))
                for doc, role, ordinal in linked:
                    c.execute(
                        "INSERT OR IGNORE INTO import_source_links VALUES (?,?,?,?)",
                        (row["id"], doc["id"], role, ordinal),
                    )
            # Files are already verified before references can become committed.
            sync_directory(stage)
            stage.rename(final)
            sync_directory(source_root)
            sync_directory(data_dir)
    except Exception as error:
        # Narrowly remove this newly-owned batch only; existing source storage is untouched.
        if stage.exists():
            shutil.rmtree(stage, ignore_errors=True)
        if final.exists():
            shutil.rmtree(final, ignore_errors=True)
        if isinstance(error, OSError):
            raise HTTPException(
                507,
                "Source storage could not complete intake. No facts were imported. Check disk space and permissions, then retry.",
            )
        raise
    return {
        "id": batch_id,
        "counts": {**counts(master, record), **reconciliation.report(rows)},
    }


@router.get("")
def batches(request: Request):
    with request.app.state.db.connect() as c:
        return [
            {
                "id": r["id"],
                "profile": r["profile"],
                "imported_at": r["imported_at"],
                "master_sha256": r["master_sha256"],
                "counts": json.loads(r["counts"]),
            }
            for r in c.execute("SELECT * FROM import_batches ORDER BY imported_at DESC")
        ]


@router.get("/sources/{document_id}")
def source(document_id: str, request: Request, download: bool = True):
    with request.app.state.db.connect() as c:
        row = c.execute(
            "SELECT * FROM source_documents WHERE id=?", (document_id,)
        ).fetchone()
    if not row or row["status"] != "available" or not row["relative_path"]:
        raise HTTPException(
            404, "Original source unavailable; structured evidence remains retained."
        )
    root = request.app.state.db.path.parent.resolve()
    path = root / row["relative_path"]
    if (
        path.is_symlink()
        or not path.resolve().is_relative_to(root / "sources")
        or not path.is_file()
    ):
        raise HTTPException(
            404,
            "Stored source is missing or unsafe; original metadata remains retained.",
        )
    try:
        stored_hash = digest(path.read_bytes())
    except OSError:
        raise HTTPException(
            404, "Stored source unreadable; original metadata remains retained."
        )
    if stored_hash != row["sha256"]:
        raise HTTPException(
            409,
            "Stored source failed its integrity check; original metadata remains retained.",
        )
    inline = not download and row["media_type"] in (
        "image/png",
        "image/jpeg",
        "text/plain",
        "application/pdf",
    )
    return FileResponse(
        path,
        media_type=row["media_type"],
        filename=row["filename"],
        content_disposition_type="inline" if inline else "attachment",
    )


@router.get("/facts/{kind}/{fact_id}")
def fact_evidence(kind: str, fact_id: str, request: Request):
    actual_kind = "STATEMENT" if kind == "STATEMENT_HOLDING" else kind
    if actual_kind not in (
        "EXECUTION",
        "IPO",
        "OPENING_POSITION",
        "INCOME_CHARGE",
        "STATEMENT",
        "ACCOUNT",
    ):
        raise HTTPException(404, "Imported fact kind not found.")
    with request.app.state.db.connect() as c:
        ids = [
            r[0]
            for r in c.execute(
                "SELECT DISTINCT batch_id FROM import_rows WHERE fact_id=?", (fact_id,)
            )
        ]
        if not ids:
            raise HTTPException(404, "Imported fact evidence not found.")
        current = reconciliation.current(c, actual_kind, fact_id)
        versions = reconciliation.revisions(c, actual_kind, fact_id)
    observations = []
    for batch_id in ids:
        detail = batch(batch_id, request)
        for row in detail["rows"]:
            if row["fact_id"] == fact_id:
                row["documents"] = [
                    d
                    for d in detail["documents"]
                    if d["id"] in {source["document_id"] for source in row["sources"]}
                ]
                observations.append(row)
    return {
        "id": fact_id,
        "kind": actual_kind,
        "current": current,
        "revisions": versions,
        "observations": observations,
    }


@router.get("/{batch_id}")
def batch(batch_id: str, request: Request):
    with request.app.state.db.connect() as c:
        batch = c.execute(
            "SELECT * FROM import_batches WHERE id=?", (batch_id,)
        ).fetchone()
        if not batch:
            raise HTTPException(404, "Import batch not found.")
        docs = {
            r["id"]: dict(r)
            for r in c.execute(
                "SELECT * FROM source_documents WHERE batch_id=? ORDER BY rowid",
                (batch_id,),
            )
        }
        root = request.app.state.db.path.parent.resolve()
        for doc in docs.values():
            doc["original_availability"] = doc["status"]
            if doc["status"] == "available":
                path = root / doc["relative_path"]
                if (
                    path.is_symlink()
                    or not path.resolve().is_relative_to(root / "sources")
                    or not path.is_file()
                ):
                    doc.update(
                        status="unavailable",
                        reason="Stored source missing; original import metadata retained.",
                    )
                else:
                    try:
                        if digest(path.read_bytes()) != doc["sha256"]:
                            doc.update(
                                status="unavailable",
                                reason="Stored source integrity mismatch; original import metadata retained.",
                            )
                    except OSError:
                        doc.update(
                            status="unavailable",
                            reason="Stored source unreadable; original import metadata retained.",
                        )
        rows = []
        for row in c.execute(
            "SELECT * FROM import_rows WHERE batch_id=? ORDER BY rowid", (batch_id,)
        ):
            links = [
                {
                    **dict(link),
                    "source_key": docs[link["document_id"]]["source_key"],
                    "filename": docs[link["document_id"]]["filename"],
                    "status": docs[link["document_id"]]["status"],
                }
                for link in c.execute(
                    "SELECT * FROM import_source_links WHERE row_id=? ORDER BY association_index",
                    (row["id"],),
                )
            ]
            rows.append(
                {
                    **dict(row),
                    "raw": json.loads(row["raw"]),
                    "gaps": json.loads(row["gaps"]),
                    "sources": links,
                    **(
                        json.loads(decision[0])
                        if (
                            decision := c.execute(
                                "SELECT evidence FROM import_decisions WHERE row_id=?",
                                (row["id"],),
                            ).fetchone()
                        )
                        else {}
                    ),
                    "original_version": 1,
                    "locator": f"/{row['section']}/{row['ordinal']}",
                }
            )
        return {
            "id": batch_id,
            "profile": batch["profile"],
            "master_sha256": batch["master_sha256"],
            "imported_at": batch["imported_at"],
            "manifest": json.loads(batch["manifest"]),
            "choices": json.loads(batch["choices"]),
            "counts": json.loads(batch["counts"]),
            "rows": rows,
            "documents": list(docs.values()),
        }

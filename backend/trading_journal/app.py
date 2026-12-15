import secrets
import sqlite3
import tempfile
from datetime import UTC, datetime
from pathlib import Path

from fastapi import FastAPI
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import (
    backups,
    candles,
    company_actions,
    coverage,
    executions,
    history,
    imports,
    income_charges,
    ipos,
    market,
    migration,
    opening_positions,
    realized_analysis,
    reviews,
    snapshots,
    symbols,
    valuations,
)
from .security import LocalOnlyMiddleware
from .storage import Database


def create_app(
    data_dir: Path, port: int = 8765, *, market_provider=None, market_clock=None
) -> FastAPI:
    app = FastAPI(title="Trading Journal", docs_url=None, redoc_url=None)
    app.add_middleware(LocalOnlyMiddleware, port=port)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, error):
        if request.url.path.startswith("/api/market"):
            return JSONResponse(
                status_code=422,
                content={
                    "detail": "Invalid quote mapping or refresh input. Check the public identifier, listing status and evidence; never enter credentials here."
                },
            )
        return await request_validation_exception_handler(request, error)

    @app.exception_handler(sqlite3.Error)
    async def storage_error(request, error):
        return JSONResponse(
            status_code=507,
            content={
                "detail": "Local storage could not complete this request. Check available disk space and permissions, then retry."
            },
        )

    data_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    backups.recover_interrupted(data_dir)
    app.state.backup_secret = secrets.token_bytes(32)
    app.include_router(backups.router)
    app.state.db = Database(data_dir / "journal.sqlite3")
    features = (
        executions,
        ipos,
        opening_positions,
        income_charges,
        snapshots,
        history,
        reviews,
        valuations,
        market,
        candles,
        coverage,
        company_actions,
        imports,
        migration,
    )
    # Build the trusted schema from application migrations, never from damaged
    # current data or the incoming archive. Keep restore reachable on corruption.
    with tempfile.TemporaryDirectory(prefix="tj-schema-") as directory:
        contract_db = Database(Path(directory) / "journal.sqlite3")
        for feature in features:
            feature.initialize(contract_db)
        backups.register_schema(contract_db)
        app.state.db.backup_contract = contract_db.backup_contract
    try:
        for feature in features:
            feature.initialize(app.state.db)
    except sqlite3.DatabaseError:
        # Public fact queries still report storage failures until a verified
        # complete archive replaces the damaged database through Data & backup.
        pass
    for feature in features:
        app.include_router(feature.router)
    app.state.market_provider = market_provider or market.configured_provider()
    app.state.market_clock = market_clock or (lambda: datetime.now(UTC))
    app.include_router(realized_analysis.router)
    app.include_router(symbols.router)
    app.mount(
        "/",
        StaticFiles(directory=Path(__file__).resolve().parents[2] / "dist", html=True),
    )
    return app

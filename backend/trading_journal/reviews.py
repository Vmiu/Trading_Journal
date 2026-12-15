"""Optional, after-the-fact reviews associated only with stable Executions."""

import base64
import binascii
import hashlib
import json
import os
from contextlib import suppress
from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field, ValidationError

from .storage import Database

router = APIRouter(prefix="/api/reviews")
MAX_IMAGE = 4 * 1024 * 1024
MAX_BODY = 6 * 1024 * 1024


def initialize(db: Database):
    db.apply_migration(
        "012-execution-reviews",
        """
        CREATE TABLE review_strategies (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized TEXT NOT NULL UNIQUE
        );
        CREATE TABLE execution_reviews (
            execution_id TEXT PRIMARY KEY REFERENCES executions(id),
            strategy_id TEXT REFERENCES review_strategies(id),
            reason TEXT NOT NULL, notes TEXT NOT NULL,
            recorded_at TEXT NOT NULL, modified_at TEXT NOT NULL
        );
        CREATE TABLE review_attachments (
            id TEXT PRIMARY KEY, execution_id TEXT NOT NULL REFERENCES executions(id),
            relative_path TEXT NOT NULL UNIQUE, filename TEXT NOT NULL,
            media_type TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
    """,
    )


class ImageInput(BaseModel):
    filename: str = Field(min_length=1, max_length=240)
    data: str = Field(max_length=5600000)


class ReviewInput(BaseModel):
    strategy: str = Field(default="", max_length=100)
    reason: str = Field(default="", max_length=4000)
    notes: str = Field(default="", max_length=20000)
    expected_modified_at: str | None = None
    screenshot: ImageInput | None = None


def attachment(row):
    return {
        key: row[key]
        for key in ("id", "filename", "media_type", "size", "sha256", "created_at")
    }


@router.get("")
def list_reviews(request: Request, currency: str = "HKD"):
    if currency not in {"HKD", "USD"}:
        raise HTTPException(422, "Choose HKD or USD.")
    with request.app.state.db.connect() as c:
        rows = c.execute(
            """
            SELECT e.id, e.side, e.trade_date, e.quantity, e.reference, e.deleted_at,
                s.code, s.name, r.reason, r.notes, r.recorded_at, r.modified_at,
                t.id strategy_id, t.name strategy
            FROM executions e JOIN symbols s ON s.id=e.symbol_id
            LEFT JOIN execution_reviews r ON r.execution_id=e.id
            LEFT JOIN review_strategies t ON t.id=r.strategy_id
            WHERE s.currency=? ORDER BY e.trade_date DESC, e.rowid DESC
        """,
            (currency,),
        ).fetchall()
        items = []
        for row in rows:
            item = dict(row)
            item["strategy_group"] = row["strategy"] or "Untagged"
            item["attachments"] = [
                attachment(a)
                for a in c.execute(
                    "SELECT * FROM review_attachments WHERE execution_id=? ORDER BY created_at,id",
                    (row["id"],),
                )
            ]
            items.append(item)
        sells = [i for i in items if i["side"] == "SELL" and i["deleted_at"] is None]
        return {
            "items": items,
            "strategies": [
                dict(r)
                for r in c.execute(
                    "SELECT id,name FROM review_strategies ORDER BY name COLLATE NOCASE"
                )
            ],
            "coverage": {
                "sell_count": len(sells),
                "tagged_sell_count": sum(bool(i["strategy_id"]) for i in sells),
            },
        }


def image_bytes(image: ImageInput):
    try:
        data = base64.b64decode(image.data, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(
            422, "The screenshot could not be read. Choose a PNG, JPEG or WebP image."
        )
    if not data or len(data) > MAX_IMAGE:
        raise HTTPException(422, "Screenshots must be no larger than 4 MiB.")
    # Serve only raster image types, selected from the bytes, never an uploaded MIME or extension.
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        media_type = "image/png"
    elif data.startswith(b"\xff\xd8\xff"):
        media_type = "image/jpeg"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        media_type = "image/webp"
    else:
        raise HTTPException(
            422,
            "Choose a PNG, JPEG or WebP screenshot. SVG, HTML and other active files are not accepted.",
        )
    return data, media_type


def files_dir(db):
    directory = db.path.parent / "files"
    if directory.is_symlink():
        raise OSError("Unsafe file directory")
    directory.mkdir(mode=0o700, exist_ok=True)
    directory.chmod(0o700)
    return directory


@router.post("/{execution_id}")
async def save_review(execution_id: str, request: Request):
    # Bound before JSON parsing or base64 decoding; the general JSON-only mutation guard stays intact.
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY:
            raise HTTPException(
                413,
                "The review is too large. Screenshots must be no larger than 4 MiB.",
            )
        body.extend(chunk)
    try:
        value = ReviewInput.model_validate(json.loads(body))
    except (ValueError, ValidationError):
        raise HTTPException(
            422,
            "Check review field lengths and choose a screenshot no larger than 4 MiB.",
        )
    image = image_bytes(value.screenshot) if value.screenshot else None
    file_path = None
    try:
        with request.app.state.db.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            if not c.execute(
                "SELECT id FROM executions WHERE id=?", (execution_id,)
            ).fetchone():
                raise HTTPException(404, "Execution not found.")
            previous = c.execute(
                "SELECT * FROM execution_reviews WHERE execution_id=?", (execution_id,)
            ).fetchone()
            if (
                previous["modified_at"] if previous else None
            ) != value.expected_modified_at:
                raise HTTPException(
                    409,
                    "This review changed elsewhere. Reopen it to review the saved version; your input is still here.",
                )
            strategy = value.strategy.strip()
            strategy_id = None
            if strategy:
                normalized = strategy.casefold()
                found = c.execute(
                    "SELECT id FROM review_strategies WHERE normalized=?", (normalized,)
                ).fetchone()
                strategy_id = found["id"] if found else str(uuid4())
                if not found:
                    c.execute(
                        "INSERT INTO review_strategies VALUES (?,?,?)",
                        (strategy_id, strategy, normalized),
                    )
            now = datetime.now(UTC).isoformat()
            c.execute(
                """INSERT INTO execution_reviews VALUES (?,?,?,?,?,?)
                ON CONFLICT(execution_id) DO UPDATE SET strategy_id=excluded.strategy_id,
                reason=excluded.reason,notes=excluded.notes,modified_at=excluded.modified_at""",
                (execution_id, strategy_id, value.reason, value.notes, now, now),
            )
            if image:
                data, media_type = image
                file_id = str(uuid4())
                relative_path = f"files/{file_id}"
                candidate_path = files_dir(request.app.state.db) / file_id
                fd = os.open(
                    candidate_path,
                    os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                    0o600,
                )
                file_path = candidate_path
                with os.fdopen(fd, "wb") as f:
                    f.write(data)
                    f.flush()
                    os.fsync(f.fileno())
                # Make the directory entry durable before committing the database reference.
                dir_fd = os.open(file_path.parent, os.O_RDONLY)
                try:
                    os.fsync(dir_fd)
                finally:
                    os.close(dir_fd)
                c.execute(
                    "INSERT INTO review_attachments VALUES (?,?,?,?,?,?,?,?)",
                    (
                        file_id,
                        execution_id,
                        relative_path,
                        value.screenshot.filename,
                        media_type,
                        len(data),
                        hashlib.sha256(data).hexdigest(),
                        now,
                    ),
                )
        return {"saved": True}
    except BaseException as error:
        if file_path is not None:
            # A crash or failed cleanup can leave an unreferenced file, never a saved review.
            with suppress(OSError):
                file_path.unlink(missing_ok=True)
        if isinstance(error, OSError):
            raise HTTPException(
                507,
                "The screenshot could not be saved locally. Check disk space and permissions, then retry. Your input is still here.",
            )
        raise


@router.get("/attachments/{file_id}")
def view_attachment(file_id: UUID, request: Request, download: bool = False):
    with request.app.state.db.connect() as c:
        row = c.execute(
            "SELECT * FROM review_attachments WHERE id=?", (str(file_id),)
        ).fetchone()
        if not row:
            raise HTTPException(404, "Screenshot not found.")
    try:
        # Reconstruct from validated UUID, never use filenames or user-provided paths.
        if row["relative_path"] != f"files/{file_id}":
            raise OSError("Invalid stored path")
        fd = os.open(
            files_dir(request.app.state.db) / str(file_id), os.O_RDONLY | os.O_NOFOLLOW
        )
        with os.fdopen(fd, "rb") as f:
            data = f.read(MAX_IMAGE + 1)
        if (
            len(data) != row["size"]
            or hashlib.sha256(data).hexdigest() != row["sha256"]
        ):
            raise OSError("Screenshot integrity mismatch")
    except OSError:
        raise HTTPException(
            503,
            "This local screenshot is unavailable or damaged. Restore it from a backup.",
        )
    from urllib.parse import quote

    disposition = "attachment" if download else "inline"
    return Response(
        data,
        media_type=row["media_type"],
        headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(row['filename'], safe='')}",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )

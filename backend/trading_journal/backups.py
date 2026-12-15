"""Complete local archives and validated replacement, without configuration or secrets."""

import base64
import binascii
import hashlib
import hmac
import io
import json
import os
import shutil
import sqlite3
import stat
import tempfile
import zipfile
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

from .executions import project
from .storage import Database

router = APIRouter(prefix="/api/backups")
FORMAT = "trading-journal-complete"
VERSION = 1
MAX_ARCHIVE = 512 * 1024 * 1024
MAX_EXPANDED = 1024 * 1024 * 1024
MAX_ENTRIES = 10000


def digest(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def schema(c):
    return [
        tuple(row)
        for row in c.execute(
            "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name"
        )
    ]


def tables(c):
    return [
        row[0]
        for row in c.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
    ]


def private_path(path):
    parts = PurePosixPath(path).parts
    if path != "/".join(parts) or "\\" in path:
        raise ValueError("Unsafe private file reference.")
    if not (
        (len(parts) == 2 and parts[0] == "files")
        or (len(parts) == 3 and parts[0] == "sources")
    ):
        raise ValueError("Unsupported private file reference.")
    for part in parts[1:]:
        if str(UUID(part)) != part:
            raise ValueError("Invalid private file identity.")
    return path


def referenced_files(c):
    """Every future external-file table must use this same relative_path/hash/size contract."""
    files = {}
    for table in tables(c):
        columns = {row[1] for row in c.execute(f"PRAGMA table_info({quote(table)})")}
        if "relative_path" not in columns:
            continue
        if not {"sha256", "size"} <= columns:
            raise ValueError("Unregistered private-file storage contract.")
        for row in c.execute(
            f"SELECT * FROM {quote(table)} WHERE relative_path IS NOT NULL"
        ):
            path = private_path(row["relative_path"])
            if table == "review_attachments" and path != f"files/{row['id']}":
                raise ValueError("Screenshot reference identity mismatch.")
            if (
                table == "source_documents"
                and path != f"sources/{row['batch_id']}/{row['id']}"
            ):
                raise ValueError("Source reference identity mismatch.")
            item = {"sha256": row["sha256"], "size": row["size"]}
            if not isinstance(item["size"], int) or item["size"] < 0:
                raise ValueError("Invalid private file size.")
            if path in files and files[path] != item:
                raise ValueError("Conflicting private file references.")
            files[path] = item
    return files


def read_private(root, path):
    private_path(path)
    candidate = root
    for part in PurePosixPath(path).parts:
        candidate /= part
        if candidate.is_symlink():
            raise ValueError("Symlink private files cannot be backed up or restored.")
    fd = os.open(candidate, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValueError("Private evidence must be a regular file.")
        return stream.read(MAX_EXPANDED + 1)


def audit(c):
    # Replay only; no persisted Position, Sale Result or Cycle competes with facts.
    return {currency: project(c, currency) for currency in ("HKD", "USD")}


def inventory(c):
    return {
        table: c.execute(f"SELECT COUNT(*) FROM {quote(table)}").fetchone()[0]
        for table in tables(c)
    }


def current_state(db):
    """Observe available local bytes without requiring an already damaged journal to open."""
    root = db.path.parent
    state = {
        "database": {},
        "private_files": {},
        "references": {},
        "database_valid": False,
    }
    try:
        data = db.path.read_bytes()
        state["database"] = {"size": len(data), "sha256": digest(data)}
    except OSError:
        state["database"] = {"state": "unreadable", "stat": tuple(db.path.stat())}
    for namespace in ("files", "sources"):
        folder = root / namespace
        if folder.is_symlink() or (folder.exists() and not folder.is_dir()):
            raise ValueError("Current private file directory is unsafe.")
        if not folder.exists():
            continue
        for current, directories, names in os.walk(folder, followlinks=False):
            for name in directories + names:
                path = Path(current) / name
                relative = path.relative_to(root).as_posix()
                if path.is_symlink():
                    state["private_files"][relative] = {
                        "state": "symlink",
                        "target": os.readlink(path),
                    }
                elif path.is_file():
                    try:
                        data = path.read_bytes()
                        state["private_files"][relative] = {
                            "size": len(data),
                            "sha256": digest(data),
                        }
                    except OSError:
                        state["private_files"][relative] = {
                            "state": "unreadable",
                            "stat": tuple(path.stat()),
                        }
    try:
        with db.connect() as c:
            state["database_valid"] = (
                c.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
                and not c.execute("PRAGMA foreign_key_check").fetchone()
            )
            for path, expected in referenced_files(c).items():
                actual = state["private_files"].get(path)
                state["references"][path] = {
                    "expected": expected,
                    "state": "missing"
                    if actual is None
                    else "verified"
                    if actual == expected
                    else "corrupt_or_unreadable",
                }
    except (sqlite3.Error, ValueError, OSError):
        state["database_valid"] = False
    return state


def fingerprint(db):
    return digest(canonical(current_state(db)))


def register_schema(db):
    with db.connect() as c:
        db.backup_contract = (
            schema(c),
            [
                row[0]
                for row in c.execute("SELECT name FROM schema_migrations ORDER BY name")
            ],
        )


def write_private(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def archive(db):
    with db.lock, tempfile.TemporaryDirectory(prefix="tj-backup-") as work:
        snapshot = Path(work) / "journal.sqlite3"
        with db.connect() as source, sqlite3.connect(snapshot) as target:
            source.backup(target)
        os.chmod(snapshot, 0o600)
        snap = Database(snapshot)
        with snap.connect() as c:
            files = referenced_files(c)
            report = audit(c)
            counts = inventory(c)
        entries = {
            "journal.sqlite3": snapshot.read_bytes(),
            "recalculation.json": canonical(report),
        }
        for path, item in files.items():
            data = read_private(db.path.parent, path)
            if len(data) != item["size"] or digest(data) != item["sha256"]:
                raise ValueError(
                    "Private source or screenshot is missing or damaged. Repair it before creating a complete backup."
                )
            entries[path] = data
        if (
            sum(len(data) for data in entries.values()) > MAX_EXPANDED
            or len(entries) + 1 > MAX_ENTRIES
        ):
            raise ValueError(
                "This journal exceeds the supported complete archive size (1 GiB / 10,000 entries)."
            )
        manifest = {
            "format": FORMAT,
            "version": VERSION,
            "created_at": datetime.now(UTC).isoformat(),
            "tables": counts,
            "files": files,
            "entries": {
                path: {"size": len(data), "sha256": digest(data)}
                for path, data in entries.items()
            },
        }
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as z:
            for path, data in {"manifest.json": canonical(manifest), **entries}.items():
                info = zipfile.ZipInfo(path)
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o600) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                z.writestr(info, data)
        data = output.getvalue()
        if len(data) > MAX_ARCHIVE:
            raise ValueError("This journal exceeds the supported 512 MiB archive size.")
        return data


@contextmanager
def validated(data, db):
    """No extraction helper: accept a closed set of regular files and write only safe paths."""
    with tempfile.TemporaryDirectory(prefix="tj-restore-", dir=db.path.parent) as work:
        root = Path(work)
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            entries = z.infolist()
            names = [info.filename for info in entries]
            if len(names) > MAX_ENTRIES or len(names) != len(set(names)):
                raise ValueError("Duplicate or excessive archive entries.")
            if sum(info.file_size for info in entries) > MAX_EXPANDED:
                raise ValueError("Expanded archive exceeds 1 GiB.")
            for info in entries:
                if (
                    stat.S_IFMT(info.external_attr >> 16) != stat.S_IFREG
                    or info.flag_bits & 1
                ):
                    raise ValueError(
                        "Only unencrypted regular archive files are accepted."
                    )
                if info.filename not in {
                    "manifest.json",
                    "journal.sqlite3",
                    "recalculation.json",
                }:
                    private_path(info.filename)
            manifest = json.loads(z.read("manifest.json"))
            if not isinstance(manifest, dict):
                raise TypeError("Invalid archive manifest structure.")
            if manifest.get("format") != FORMAT or manifest.get("version") != VERSION:
                raise ValueError("Incompatible archive version.")
            expected = manifest["entries"]
            if set(names) != {"manifest.json", *expected} or not {
                "journal.sqlite3",
                "recalculation.json",
            } <= set(expected):
                raise ValueError("Missing or unexpected archive files.")
            for path, item in expected.items():
                content = z.read(path)
                if len(content) != item["size"] or digest(content) != item["sha256"]:
                    raise ValueError("Archive integrity check failed.")
                write_private(root / path, content)
        for directory in sorted(
            {p.parent for p in root.rglob("*") if p.is_file()},
            key=lambda p: len(p.parts),
            reverse=True,
        ):
            sync_dir(directory)
        staged = Database(root / "journal.sqlite3")
        with staged.connect() as c:
            c.execute("PRAGMA trusted_schema=OFF")
            if schema(c) != db.backup_contract[0]:
                raise ValueError(
                    "Incompatible journal schema. Use the same application schema as the backup."
                )
            if [
                row[0]
                for row in c.execute("SELECT name FROM schema_migrations ORDER BY name")
            ] != db.backup_contract[1]:
                raise ValueError("Incompatible application migration registry.")
            if (
                c.execute("PRAGMA integrity_check").fetchone()[0] != "ok"
                or c.execute("PRAGMA foreign_key_check").fetchone()
            ):
                raise ValueError("Database integrity or references are invalid.")
            files = referenced_files(c)
            if files != manifest["files"] or set(expected) != {
                "journal.sqlite3",
                "recalculation.json",
                *files,
            }:
                raise ValueError(
                    "Archive private-file references do not match the database."
                )
            for path, item in files.items():
                if expected[path] != item:
                    raise ValueError("Private-file hashes do not match the database.")
            if inventory(c) != manifest["tables"]:
                raise ValueError("Database inventory does not match the archive.")
            report = audit(c)
            if canonical(report) != (root / "recalculation.json").read_bytes():
                raise ValueError(
                    "Recalculation differs from the backup. No data was replaced."
                )
        yield root, manifest, report


def recovery_paths(root, operation):
    identifier = str(UUID(operation["id"]))
    if identifier != operation["id"]:
        raise ValueError("Invalid recovery identity.")
    safety = root / "safety-copies" / identifier
    if safety.parent.is_symlink() or safety.is_symlink():
        raise ValueError("Unsafe safety copy directory.")
    return safety


def recover_interrupted(root):
    """A pending write-ahead marker always rolls back on startup; safety copies remain."""
    marker = root / "restore-operation.json"
    if not marker.exists():
        return
    operation = json.loads(marker.read_text())
    safety = recovery_paths(root, operation)
    if (safety / "journal.sqlite3").is_file():
        os.replace(safety / "journal.sqlite3", root / "journal.sqlite3")
    for name in ("files", "sources"):
        old = safety / name
        destination = root / name
        if old.exists():
            if destination.exists():
                if destination.is_symlink() or not destination.is_dir():
                    raise OSError("Unsafe interrupted restore destination")
                shutil.rmtree(destination)
            os.replace(old, destination)
        elif not operation[f"had_{name}"] and destination.exists():
            if destination.is_symlink() or not destination.is_dir():
                raise OSError("Unsafe interrupted restore destination")
            shutil.rmtree(destination)
    marker.unlink()
    sync_dir(root)


def replace(db, staged):
    root = db.path.parent
    identifier = str(uuid4())
    safety = recovery_paths(root, {"id": identifier})
    safety.mkdir(mode=0o700, parents=True)
    complete = True
    try:
        write_private(safety / "before.zip", archive(db))
    except (ValueError, OSError, sqlite3.Error, ArithmeticError):
        complete = False
    write_private(
        safety / "recovery-manifest.json",
        canonical(
            {
                "kind": "complete_backup_and_originals"
                if complete
                else "incomplete_recovery_snapshot",
                "complete_backup": complete,
                "note": "Original database and all available private files are retained exactly. Missing, corrupt or unreadable current data cannot be recreated by this safety snapshot.",
                "state": current_state(db),
            }
        ),
    )
    sync_dir(safety)
    sync_dir(safety.parent)
    # Retain entire old private directories as well as referenced evidence in before.zip.
    operation = {"id": identifier}
    for name in ("files", "sources"):
        destination = root / name
        if destination.is_symlink() or (
            destination.exists() and not destination.is_dir()
        ):
            raise ValueError(
                "Current private file directory is unsafe. No data was replaced."
            )
        operation[f"had_{name}"] = destination.exists()
        (staged / name).mkdir(mode=0o700, exist_ok=True)
    marker = root / "restore-operation.json"
    write_private(marker, canonical(operation))
    sync_dir(root)
    try:
        for name in ("files", "sources"):
            if operation[f"had_{name}"]:
                os.replace(root / name, safety / name)
                sync_dir(safety)
            os.replace(staged / name, root / name)
        os.replace(db.path, safety / "journal.sqlite3")
        sync_dir(safety)
        os.replace(staged / "journal.sqlite3", db.path)
        sync_dir(root)
        marker.unlink()
        sync_dir(root)
    except BaseException:
        recover_interrupted(root)
        raise
    return {
        "path": str(safety / "before.zip" if complete else safety),
        "complete": complete,
    }


async def payload(request):
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_ARCHIVE * 4 // 3 + 8192:
            raise HTTPException(413, "Choose a complete archive of at most 512 MiB.")
    try:
        value = json.loads(body)
        if not isinstance(value, dict):
            raise TypeError()
        data = base64.b64decode(value["archive"], validate=True)
        if len(data) > MAX_ARCHIVE:
            raise ValueError()
        return value, data
    except (ValueError, KeyError, TypeError, binascii.Error):
        raise HTTPException(422, "Choose a valid complete backup archive.")


def token(request, data, state):
    return hmac.new(
        request.app.state.backup_secret,
        f"{digest(data)}:{state}".encode(),
        hashlib.sha256,
    ).hexdigest()


def error():
    return HTTPException(
        422,
        "Backup validation or local storage failed. No journal data was replaced. Check archive integrity, compatibility, private files, disk space and permissions.",
    )


@router.get("/download")
def download(request: Request):
    try:
        data = archive(request.app.state.db)
    except (ValueError, OSError, sqlite3.Error):
        raise HTTPException(
            503,
            "Complete backup could not be created. A private source or screenshot may be missing, damaged or unsafe; check local storage and retry.",
        )
    date = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    return Response(
        data,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="trading-journal-{date}.zip"'
        },
    )


@router.post("/preview")
async def preview(request: Request):
    _, data = await payload(request)
    db = request.app.state.db
    try:
        with db.lock, validated(data, db) as (_, manifest, report):
            observed = current_state(db)
            state = digest(canonical(observed))
            current_complete = observed["database_valid"] and all(
                item["state"] == "verified" for item in observed["references"].values()
            )
            try:
                with db.connect() as c:
                    current = inventory(c)
            except sqlite3.Error:
                current = {"unreadable_current_database": 1}
            return {
                "token": token(request, data, state),
                "incoming": manifest["tables"],
                "current": current,
                "private_files": len(manifest["files"]),
                "created_at": manifest["created_at"],
                "current_complete": current_complete,
                "recalculation": report,
            }
    except (
        ValueError,
        OSError,
        sqlite3.Error,
        zipfile.BadZipFile,
        KeyError,
        TypeError,
        ArithmeticError,
        AttributeError,
        NotImplementedError,
        RuntimeError,
    ):
        raise error()


@router.post("/restore")
async def restore(request: Request):
    value, data = await payload(request)
    if value.get("confirm") is not True:
        raise HTTPException(
            422, "Review the preview and explicitly confirm replacement."
        )
    db = request.app.state.db
    try:
        with db.lock, validated(data, db) as (staged, manifest, report):
            if not hmac.compare_digest(
                str(value.get("token", "")), token(request, data, fingerprint(db))
            ):
                raise HTTPException(
                    409,
                    "The current journal, archive or server changed. Preview replacement again before confirming.",
                )
            safety = replace(db, staged)
            return {
                "restored": True,
                "safety_copy": safety["path"],
                "safety_complete": safety["complete"],
                "incoming": manifest["tables"],
                "private_files": len(manifest["files"]),
                "recalculation": report,
            }
    except (
        ValueError,
        OSError,
        sqlite3.Error,
        zipfile.BadZipFile,
        KeyError,
        TypeError,
        ArithmeticError,
        AttributeError,
        NotImplementedError,
        RuntimeError,
    ):
        raise error()

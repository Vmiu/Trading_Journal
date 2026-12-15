"""Transactional SQLite storage shared by feature modules."""

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from threading import RLock


class Database:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.path = path
        self.lock = RLock()

    @contextmanager
    def connect(self):
        with self.lock, self._connect() as connection:
            yield connection

    @contextmanager
    def _connect(self):
        connection = sqlite3.connect(self.path, timeout=5)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def apply_migration(self, name: str, sql: str):
        with self.connect() as connection:
            connection.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)"
            )
            if not connection.execute(
                "SELECT 1 FROM schema_migrations WHERE name = ?", (name,)
            ).fetchone():
                # Execute statements inside the transaction; executescript commits implicitly.
                for statement in sql.split(";"):
                    if statement.strip():
                        connection.execute(statement)
                connection.execute("INSERT INTO schema_migrations VALUES (?)", (name,))

"""Shared credential and durable request policies for all market fetch purposes."""

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from uuid import uuid4

from fastapi import HTTPException


class MarketError(Exception):
    pass


def validate_public_evidence(key, values, message):
    if any(
        (key and key in value)
        or re.search(
            r"(?i)\b(api[_-]?(token|key)|access[_-]?token|authorization)\s*[:=]",
            value,
        )
        for value in values
    ):
        raise HTTPException(422, message)


@dataclass
class RefreshAttempt:
    """Use under the shared refresh lock, with caller-owned transactions.

    Commit reserve before network I/O: an unexpected interruption then remains
    durable and spends quota. Eligibility and response handling belong to callers.
    """

    symbol_id: str
    started: datetime
    purpose: str
    id: str = field(default_factory=lambda: str(uuid4()))
    verification_id: str | None = None
    sent: bool = False

    def reserve(self, c, provider, reason):
        if not provider.key:
            raise MarketError(
                "provider_not_configured: EODHD API key is not configured; no request sent"
            )
        daily = c.execute(
            "SELECT COUNT(*) FROM quote_refresh_attempts WHERE request_sent=1 AND attempted_at>=?",
            (self.started.date().isoformat(),),
        ).fetchone()[0]
        minute = c.execute(
            "SELECT COUNT(*) FROM quote_refresh_attempts WHERE request_sent=1 AND attempted_at>=?",
            ((self.started - timedelta(minutes=1)).isoformat(),),
        ).fetchone()[0]
        if daily >= provider.daily_limit or minute >= provider.minute_limit:
            raise MarketError(
                "rate_limited: configured local API budget exhausted; no request sent"
            )
        self._insert(c, None, "interrupted", reason, True)
        self.sent = True

    def complete(self, c, completed, reason, observation_id=None):
        self._update(c, completed, "success", reason, observation_id)

    def fail(self, c, completed, reason):
        if self.sent:
            self._update(c, completed, "failed", reason)
        else:
            self._insert(c, completed, "skipped", reason, False)

    def _insert(self, c, completed, status, reason, sent):
        c.execute(
            """INSERT INTO quote_refresh_attempts
            (id,symbol_id,verification_id,attempted_at,completed_at,status,reason,request_sent,observation_id,purpose)
            VALUES (?,?,?,?,?,?,?,?,NULL,?)""",
            (
                self.id,
                self.symbol_id,
                self.verification_id,
                self.started.isoformat(),
                completed.isoformat() if completed else None,
                status,
                reason,
                int(sent),
                self.purpose,
            ),
        )

    def _update(self, c, completed, status, reason, observation_id=None):
        c.execute(
            "UPDATE quote_refresh_attempts SET completed_at=?,status=?,reason=?,observation_id=? WHERE id=?",
            (completed.isoformat(), status, reason, observation_id, self.id),
        )

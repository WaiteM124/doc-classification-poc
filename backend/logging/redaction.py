"""PII redaction for structured logs and trace output.

Redacts:
- Email addresses
- UK phone numbers (07xxx, +44, 0800, 01xxx, etc.)
- UK National Insurance numbers (AB123456C pattern)
"""

from __future__ import annotations

import re

_EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}", re.IGNORECASE)
_UK_PHONE_RE = re.compile(
    r"(?<!\d)("
    r"\+44[\s\-]?\d{2,4}[\s\-]?\d{3,4}[\s\-]?\d{3,4}"
    r"|0\d{3,4}[\s\-]?\d{3,4}[\s\-]?\d{3,4}"
    r")(?!\d)",
    re.IGNORECASE,
)
_NI_RE = re.compile(
    r"\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b",
    re.IGNORECASE,
)


def redact(text: str) -> str:
    """Return `text` with PII replaced by redaction tokens."""
    text = _EMAIL_RE.sub("[EMAIL REDACTED]", text)
    text = _UK_PHONE_RE.sub("[PHONE REDACTED]", text)
    text = _NI_RE.sub("[NI REDACTED]", text)
    return text

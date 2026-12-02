"""Tests for PII redaction."""

from __future__ import annotations

from backend.logging.redaction import redact


def test_email_redacted() -> None:
    result = redact("Contact john.smith@example.com for details")
    assert "john.smith@example.com" not in result
    assert "[EMAIL REDACTED]" in result


def test_uk_mobile_redacted() -> None:
    result = redact("Call me on 07712 345678 anytime")
    assert "07712 345678" not in result
    assert "[PHONE REDACTED]" in result


def test_uk_ni_redacted() -> None:
    result = redact("NI number AB 12 34 56 C is confirmed")
    assert "AB 12 34 56 C" not in result
    assert "[NI REDACTED]" in result


def test_no_false_positives_on_clean_text() -> None:
    text = "The invoice total is £1,234.56. See clause 3.2 for payment terms."
    assert redact(text) == text


def test_multiple_emails_all_redacted() -> None:
    text = "CC: alice@a.com and bob@b.org"
    result = redact(text)
    assert "alice@a.com" not in result
    assert "bob@b.org" not in result


def test_uk_landline_redacted() -> None:
    result = redact("Office: 0121 234 5678 — please call during business hours")
    assert "0121 234 5678" not in result
    assert "[PHONE REDACTED]" in result

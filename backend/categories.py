"""Canonical category list and per-class policy thresholds."""

from __future__ import annotations

CATEGORIES: list[str] = [
    "Contract",
    "Invoice",
    "Employee Grievance",
    "Policy Query",
    "Compliance Report",
    "Health & Safety Incident",
    "Disciplinary / HR Case",
    "Employment Tribunal Notice",
    "Client Onboarding / KYC",
    "Insurance Certificate",
    "Supplier Agreement",
    "General Correspondence",
]

# Per-class confidence thresholds — set by error cost.
# Scores below threshold route to Human Review (fail-closed).
THRESHOLDS: dict[str, float] = {
    # High-risk: sensitive HR/legal documents
    "Employee Grievance": 0.95,
    "Compliance Report": 0.95,
    "Employment Tribunal Notice": 0.95,
    "Disciplinary / HR Case": 0.95,
    # Lower-risk: routine operational documents
    "Invoice": 0.85,
    "Policy Query": 0.85,
    "General Correspondence": 0.85,
    # Standard: remaining five classes
    "Contract": 0.90,
    "Health & Safety Incident": 0.90,
    "Client Onboarding / KYC": 0.90,
    "Insurance Certificate": 0.90,
    "Supplier Agreement": 0.90,
}

POLICY_VERSION = "v1.0.0"

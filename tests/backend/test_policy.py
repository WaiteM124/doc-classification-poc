"""Tests for the policy engine."""

from __future__ import annotations

from backend.policy.engine import RouteDecision, evaluate


def test_auto_route_above_threshold() -> None:
    result = evaluate("Invoice", 0.90)
    assert result.decision == RouteDecision.AUTO_ROUTE


def test_human_review_below_threshold() -> None:
    result = evaluate("Invoice", 0.84)
    assert result.decision == RouteDecision.HUMAN_REVIEW


def test_high_risk_requires_high_confidence() -> None:
    result = evaluate("Employee Grievance", 0.94)
    assert result.decision == RouteDecision.HUMAN_REVIEW

    result2 = evaluate("Employee Grievance", 0.96)
    assert result2.decision == RouteDecision.AUTO_ROUTE


def test_missing_config_fails_closed() -> None:
    result = evaluate("Unknown Category", 0.99)
    assert result.decision == RouteDecision.HUMAN_REVIEW
    assert "no policy config" in result.reason


def test_custom_thresholds_applied() -> None:
    custom = {"Invoice": 0.70}
    result = evaluate("Invoice", 0.75, custom_thresholds=custom)
    assert result.decision == RouteDecision.AUTO_ROUTE


def test_at_exact_threshold_auto_routes() -> None:
    result = evaluate("Contract", 0.90)
    assert result.decision == RouteDecision.AUTO_ROUTE


def test_all_standard_categories_covered() -> None:
    from backend.categories import CATEGORIES, THRESHOLDS

    for cat in CATEGORIES:
        assert cat in THRESHOLDS, f"{cat!r} missing from THRESHOLDS"

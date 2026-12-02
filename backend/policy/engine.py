"""Per-class fail-closed policy engine.

Always routes to Human Review when:
  - Policy config is missing for the predicted class
  - Calibrated score is below the class threshold

Auto-routes only when score >= class threshold.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from backend.categories import POLICY_VERSION, THRESHOLDS


class RouteDecision(StrEnum):
    AUTO_ROUTE = "auto_route"
    HUMAN_REVIEW = "human_review"


@dataclass
class PolicyResult:
    decision: RouteDecision
    predicted_class: str
    threshold: float | None
    calibrated_score: float
    policy_version: str
    reason: str


def evaluate(
    predicted_class: str,
    calibrated_score: float,
    custom_thresholds: dict[str, float] | None = None,
) -> PolicyResult:
    """Apply policy gate. Returns PolicyResult — never raises."""
    thresholds = custom_thresholds if custom_thresholds is not None else THRESHOLDS

    # Fail closed: class not in policy config
    if predicted_class not in thresholds:
        return PolicyResult(
            decision=RouteDecision.HUMAN_REVIEW,
            predicted_class=predicted_class,
            threshold=None,
            calibrated_score=calibrated_score,
            policy_version=POLICY_VERSION,
            reason=f"no policy config for class '{predicted_class}'",
        )

    threshold = thresholds[predicted_class]

    if calibrated_score >= threshold:
        return PolicyResult(
            decision=RouteDecision.AUTO_ROUTE,
            predicted_class=predicted_class,
            threshold=threshold,
            calibrated_score=calibrated_score,
            policy_version=POLICY_VERSION,
            reason=f"calibrated score {calibrated_score:.3f} >= threshold {threshold:.2f}",
        )

    return PolicyResult(
        decision=RouteDecision.HUMAN_REVIEW,
        predicted_class=predicted_class,
        threshold=threshold,
        calibrated_score=calibrated_score,
        policy_version=POLICY_VERSION,
        reason=f"calibrated score {calibrated_score:.3f} < threshold {threshold:.2f}",
    )

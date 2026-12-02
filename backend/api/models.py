"""Pydantic models for API request/response shapes."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ClassifyResponse(BaseModel):
    filename: str
    predicted_class: str
    calibrated_score: float
    raw_score: float
    top2: list[tuple[str, float]]
    tier: int  # 1 or 2
    tier2_rationale: str | None = None
    tier2_alternatives: list[str] | None = None
    tier2_provider: str | None = None
    prompt_hash: str | None = None
    route_decision: str
    route_reason: str
    policy_version: str
    extraction_path: str
    fail_reason: str | None = None
    idempotency_key: str
    case_id: str | None = None
    duplicate_prevented: bool = False
    latency_ms: float
    log_snippet: str  # PII-redacted


class BatchResult(BaseModel):
    results: list[ClassifyResponse]
    total: int
    queue_depth: int
    native_pdf_count: int
    ocr_count: int
    docx_count: int
    failed_count: int
    tier1_count: int
    tier2_count: int
    auto_route_count: int
    human_review_count: int
    p95_latency_ms: float


class CaseRecord(BaseModel):
    case_id: str
    idempotency_key: str
    filename: str
    predicted_class: str
    calibrated_score: float
    route_decision: str
    policy_version: str
    created_at: datetime
    duplicate_prevented: bool = False


class ReviewQueueItem(BaseModel):
    id: str
    filename: str
    predicted_class: str
    calibrated_score: float
    threshold: float | None
    top2: list[tuple[str, float]]
    tier2_rationale: str | None = None
    tier2_alternatives: list[str] | None = None
    created_at: datetime
    status: str = "pending"  # pending | confirmed | corrected


class ReviewDecision(BaseModel):
    action: str = Field(..., pattern="^(confirm|correct)$")
    corrected_class: str | None = None
    note: str | None = None
    reviewer: str = "anonymous"


class VerifiedLabel(BaseModel):
    id: str
    filename: str
    original_predicted_class: str
    verified_class: str
    action: str
    reviewer: str
    model_version: str
    policy_version: str
    prompt_hash: str | None
    timestamp: datetime
    note: str | None = None


class EvalMetrics(BaseModel):
    macro_f1: float
    per_class_f1: dict[str, float]
    ece_raw: float
    ece_calibrated: float
    auto_route_coverage: float
    auto_route_accuracy: float
    p95_latency_ms: float
    reliability_bins: list[dict[str, float]]
    confusion_highlights: list[dict[str, Any]]
    n_holdout: int
    model_version: str
    policy_version: str


class ThresholdSimRequest(BaseModel):
    thresholds: dict[str, float]


class ThresholdSimResponse(BaseModel):
    auto_route_coverage: float
    auto_route_accuracy: float
    missed_high_risk: int
    daily_human_review_volume: int  # scaled to 2000 docs/day
    per_class_coverage: dict[str, float]

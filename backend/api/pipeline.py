"""Full classify pipeline: Extract -> Classify + Calibrate -> Policy Gate -> Case API."""

from __future__ import annotations

import hashlib
import logging
import time
import uuid

from backend.api import store
from backend.api.models import ClassifyResponse
from backend.categories import POLICY_VERSION, THRESHOLDS
from backend.classification.tier1 import predict as tier1_predict
from backend.classification.tier2 import get_llm_adapter
from backend.extraction.router import ExtractionPath, extract
from backend.logging.redaction import redact
from backend.policy.engine import RouteDecision, evaluate

logger = logging.getLogger(__name__)


def run_pipeline(
    filename: str,
    data: bytes,
    custom_thresholds: dict[str, float] | None = None,
) -> ClassifyResponse:
    """Run the full classify pipeline for one document."""
    t0 = time.monotonic()

    # Stage 1: Extraction
    extraction = extract(filename, data)

    if not extraction.succeeded:
        latency_ms = (time.monotonic() - t0) * 1000
        idempotency_key = _idempotency_key(data, POLICY_VERSION)
        log_snippet = redact(
            f"filename={filename} extraction_failed reason={extraction.fail_reason}"
        )
        return ClassifyResponse(
            filename=filename,
            predicted_class="",
            calibrated_score=0.0,
            raw_score=0.0,
            top2=[],
            tier=0,
            route_decision=RouteDecision.HUMAN_REVIEW,
            route_reason=f"extraction failed: {extraction.fail_reason}",
            policy_version=POLICY_VERSION,
            extraction_path=ExtractionPath.FAILED,
            fail_reason=str(extraction.fail_reason),
            idempotency_key=idempotency_key,
            latency_ms=latency_ms,
            log_snippet=log_snippet,
        )

    text = extraction.text

    # Stage 2: Tier-1 classification
    thresholds = custom_thresholds if custom_thresholds is not None else THRESHOLDS
    tier1 = tier1_predict(text)
    top_class = tier1.predicted_class
    calibrated_score = tier1.calibrated_scores[top_class]
    raw_score = tier1.raw_scores[top_class]
    tier = 1
    tier2_rationale = None
    tier2_alternatives = None
    tier2_provider = None
    prompt_hash = None

    # Stage 3: Tier-2 escalation if below threshold
    class_threshold = thresholds.get(top_class, 0.90)
    if calibrated_score < class_threshold:
        adapter = get_llm_adapter()
        t2 = adapter.classify(text)
        top_class = t2.predicted_class
        calibrated_score = tier1.calibrated_scores.get(top_class, calibrated_score)
        raw_score = tier1.raw_scores.get(top_class, raw_score)
        tier = 2
        tier2_rationale = t2.rationale
        tier2_alternatives = t2.top2_alternatives
        tier2_provider = t2.provider
        prompt_hash = t2.prompt_hash

    # Stage 4: Policy gate
    policy = evaluate(top_class, calibrated_score, custom_thresholds)

    # Stage 5: Case management (idempotent)
    idempotency_key = _idempotency_key(data, POLICY_VERSION)
    case_record, duplicate = store.upsert_case(
        idempotency_key=idempotency_key,
        filename=filename,
        predicted_class=top_class,
        calibrated_score=calibrated_score,
        route_decision=policy.decision,
        policy_version=POLICY_VERSION,
    )

    # Queue for human review if needed
    if policy.decision == RouteDecision.HUMAN_REVIEW:
        item_id = str(uuid.uuid4())
        store.add_to_review_queue(
            item_id=item_id,
            filename=filename,
            predicted_class=top_class,
            calibrated_score=calibrated_score,
            threshold=policy.threshold,
            top2=tier1.top2,
            tier2_rationale=tier2_rationale,
            tier2_alternatives=tier2_alternatives,
        )

    latency_ms = (time.monotonic() - t0) * 1000

    # PII-redacted log snippet
    log_snippet = redact(
        f"filename={filename} path={extraction.path} tier={tier} "
        f"class={top_class} cal={calibrated_score:.3f} raw={raw_score:.3f} "
        f"decision={policy.decision} latency_ms={latency_ms:.1f}"
    )

    return ClassifyResponse(
        filename=filename,
        predicted_class=top_class,
        calibrated_score=calibrated_score,
        raw_score=raw_score,
        top2=tier1.top2,
        tier=tier,
        tier2_rationale=tier2_rationale,
        tier2_alternatives=tier2_alternatives,
        tier2_provider=tier2_provider,
        prompt_hash=prompt_hash,
        route_decision=policy.decision,
        route_reason=policy.reason,
        policy_version=POLICY_VERSION,
        extraction_path=extraction.path,
        fail_reason=None,
        idempotency_key=idempotency_key,
        case_id=case_record.case_id,
        duplicate_prevented=duplicate,
        latency_ms=latency_ms,
        log_snippet=log_snippet,
    )


def _idempotency_key(data: bytes, policy_version: str) -> str:
    file_hash = hashlib.sha256(data).hexdigest()
    return f"{file_hash}:{policy_version}"

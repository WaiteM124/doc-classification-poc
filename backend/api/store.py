"""In-memory stores for cases, review queue, and verified labels.

In production these would be backed by a database. For this POC, all state
is in-process (reset on restart), which is intentional for a Vercel POC
where persistence is scoped to the serverless function lifetime.
"""

from __future__ import annotations

import threading
from datetime import UTC, datetime

from backend.api.models import CaseRecord, ReviewQueueItem, VerifiedLabel

_lock = threading.Lock()

# case_id -> CaseRecord
_cases: dict[str, CaseRecord] = {}
# idempotency_key -> case_id (for duplicate detection)
_idempotency_index: dict[str, str] = {}
# review queue item id -> ReviewQueueItem
_review_queue: dict[str, ReviewQueueItem] = {}
# verified label id -> VerifiedLabel
_verified_labels: dict[str, VerifiedLabel] = {}

MODEL_VERSION = "tier1-tfidf-lr-v1"


def upsert_case(
    *,
    idempotency_key: str,
    filename: str,
    predicted_class: str,
    calibrated_score: float,
    route_decision: str,
    policy_version: str,
) -> tuple[CaseRecord, bool]:
    """Create or return existing case. Returns (record, duplicate_prevented)."""
    import uuid

    with _lock:
        if idempotency_key in _idempotency_index:
            existing_id = _idempotency_index[idempotency_key]
            return _cases[existing_id], True

        case_id = str(uuid.uuid4())
        record = CaseRecord(
            case_id=case_id,
            idempotency_key=idempotency_key,
            filename=filename,
            predicted_class=predicted_class,
            calibrated_score=calibrated_score,
            route_decision=route_decision,
            policy_version=policy_version,
            created_at=datetime.now(UTC),
            duplicate_prevented=False,
        )
        _cases[case_id] = record
        _idempotency_index[idempotency_key] = case_id
        return record, False


def list_cases() -> list[CaseRecord]:
    with _lock:
        return list(_cases.values())


def add_to_review_queue(
    *,
    item_id: str,
    filename: str,
    predicted_class: str,
    calibrated_score: float,
    threshold: float | None,
    top2: list[tuple[str, float]],
    tier2_rationale: str | None = None,
    tier2_alternatives: list[str] | None = None,
) -> ReviewQueueItem:
    item = ReviewQueueItem(
        id=item_id,
        filename=filename,
        predicted_class=predicted_class,
        calibrated_score=calibrated_score,
        threshold=threshold,
        top2=top2,
        tier2_rationale=tier2_rationale,
        tier2_alternatives=tier2_alternatives,
        created_at=datetime.now(UTC),
        status="pending",
    )
    with _lock:
        _review_queue[item_id] = item
    return item


def get_review_queue() -> list[ReviewQueueItem]:
    with _lock:
        return [i for i in _review_queue.values() if i.status == "pending"]


def decide_review_item(
    item_id: str,
    action: str,
    corrected_class: str | None,
    reviewer: str,
    note: str | None,
    prompt_hash: str | None,
    policy_version: str,
) -> VerifiedLabel | None:
    import uuid

    with _lock:
        item = _review_queue.get(item_id)
        if item is None:
            return None
        if item.status != "pending":
            return None

        verified_class = (
            corrected_class if action == "correct" and corrected_class else item.predicted_class
        )
        item.status = "confirmed" if action == "confirm" else "corrected"
        label = VerifiedLabel(
            id=str(uuid.uuid4()),
            filename=item.filename,
            original_predicted_class=item.predicted_class,
            verified_class=verified_class,
            action=action,
            reviewer=reviewer,
            model_version=MODEL_VERSION,
            policy_version=policy_version,
            prompt_hash=prompt_hash,
            timestamp=datetime.now(UTC),
            note=note,
        )
        _verified_labels[label.id] = label
        return label


def list_verified_labels() -> list[VerifiedLabel]:
    with _lock:
        return list(_verified_labels.values())


def reset_all() -> None:
    """For testing only."""
    with _lock:
        _cases.clear()
        _idempotency_index.clear()
        _review_queue.clear()
        _verified_labels.clear()

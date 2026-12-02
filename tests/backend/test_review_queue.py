"""Tests for the review queue and verified label store."""

from __future__ import annotations

import pytest
from backend.api import store
from backend.categories import POLICY_VERSION


@pytest.fixture(autouse=True)
def reset_store() -> None:
    store.reset_all()


def _add_item(item_id: str = "item-001") -> None:
    store.add_to_review_queue(
        item_id=item_id,
        filename="test.pdf",
        predicted_class="Employee Grievance",
        calibrated_score=0.82,
        threshold=0.95,
        top2=[("Employee Grievance", 0.82), ("Disciplinary / HR Case", 0.11)],
        tier2_rationale="Borderline HR document",
    )


def test_item_appears_in_queue() -> None:
    _add_item()
    queue = store.get_review_queue()
    assert len(queue) == 1
    assert queue[0].status == "pending"


def test_confirm_records_provenance() -> None:
    _add_item()
    label = store.decide_review_item(
        item_id="item-001",
        action="confirm",
        corrected_class=None,
        reviewer="reviewer@example.com",
        note="Looks correct",
        prompt_hash="abc123",
        policy_version=POLICY_VERSION,
    )
    assert label is not None
    assert label.action == "confirm"
    assert label.verified_class == "Employee Grievance"
    assert label.reviewer == "reviewer@example.com"
    assert label.policy_version == POLICY_VERSION
    assert label.model_version
    assert label.timestamp

    # Item removed from pending queue
    assert len(store.get_review_queue()) == 0


def test_correct_stores_new_class() -> None:
    _add_item()
    label = store.decide_review_item(
        item_id="item-001",
        action="correct",
        corrected_class="Disciplinary / HR Case",
        reviewer="reviewer2",
        note="Actually a disciplinary case",
        prompt_hash=None,
        policy_version=POLICY_VERSION,
    )
    assert label is not None
    assert label.verified_class == "Disciplinary / HR Case"
    assert label.original_predicted_class == "Employee Grievance"
    assert label.action == "correct"


def test_cannot_decide_twice() -> None:
    _add_item()
    store.decide_review_item(
        item_id="item-001",
        action="confirm",
        corrected_class=None,
        reviewer="r",
        note=None,
        prompt_hash=None,
        policy_version=POLICY_VERSION,
    )
    # Second decision should return None
    result = store.decide_review_item(
        item_id="item-001",
        action="confirm",
        corrected_class=None,
        reviewer="r2",
        note=None,
        prompt_hash=None,
        policy_version=POLICY_VERSION,
    )
    assert result is None


def test_verified_labels_persisted() -> None:
    _add_item("a")
    _add_item("b")
    store.decide_review_item("a", "confirm", None, "r", None, None, POLICY_VERSION)
    store.decide_review_item("b", "correct", "Contract", "r", None, None, POLICY_VERSION)
    labels = store.list_verified_labels()
    assert len(labels) == 2

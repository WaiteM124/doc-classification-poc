"""Tests for case management idempotency."""

from __future__ import annotations

import pytest
from backend.api import store


@pytest.fixture(autouse=True)
def reset_store() -> None:
    store.reset_all()


def test_duplicate_write_prevented() -> None:
    record1, dup1 = store.upsert_case(
        idempotency_key="hash:v1.0.0",
        filename="test.pdf",
        predicted_class="Invoice",
        calibrated_score=0.92,
        route_decision="auto_route",
        policy_version="v1.0.0",
    )
    assert not dup1
    assert record1.case_id

    record2, dup2 = store.upsert_case(
        idempotency_key="hash:v1.0.0",
        filename="test.pdf",
        predicted_class="Invoice",
        calibrated_score=0.92,
        route_decision="auto_route",
        policy_version="v1.0.0",
    )
    assert dup2
    assert record2.case_id == record1.case_id


def test_different_policy_version_creates_new_case() -> None:
    record1, _ = store.upsert_case(
        idempotency_key="hash:v1.0.0",
        filename="test.pdf",
        predicted_class="Invoice",
        calibrated_score=0.92,
        route_decision="auto_route",
        policy_version="v1.0.0",
    )
    record2, dup = store.upsert_case(
        idempotency_key="hash:v2.0.0",
        filename="test.pdf",
        predicted_class="Invoice",
        calibrated_score=0.92,
        route_decision="auto_route",
        policy_version="v2.0.0",
    )
    assert not dup
    assert record2.case_id != record1.case_id


def test_multiple_different_docs_stored() -> None:
    for i in range(5):
        store.upsert_case(
            idempotency_key=f"hash{i}:v1.0.0",
            filename=f"doc_{i}.pdf",
            predicted_class="Contract",
            calibrated_score=0.95,
            route_decision="auto_route",
            policy_version="v1.0.0",
        )
    assert len(store.list_cases()) == 5

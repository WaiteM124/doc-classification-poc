"""FastAPI application entrypoint.

Runs locally via: uvicorn backend.main:app --reload
Deployed on Vercel via vercel.json builds config.
"""

from __future__ import annotations

import logging
from typing import Annotated

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from backend.api import store
from backend.api.models import (
    BatchResult,
    ClassifyResponse,
    EvalMetrics,
    ReviewDecision,
    ThresholdSimRequest,
    ThresholdSimResponse,
)
from backend.api.pipeline import run_pipeline
from backend.categories import CATEGORIES, POLICY_VERSION, THRESHOLDS

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="Document Classification POC",
    version="0.1.0",
    description="Tiered calibrated document classification pipeline.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.post("/api/classify", response_model=ClassifyResponse)
async def classify_single(file: UploadFile = File(...)) -> ClassifyResponse:
    """Classify a single uploaded document."""
    data = await file.read()
    filename = file.filename or "unknown"
    return run_pipeline(filename, data)


@app.post("/api/classify/batch", response_model=BatchResult)
async def classify_batch(
    files: list[UploadFile] = File(default=[]),
    synthetic_burst: Annotated[int | None, Form()] = None,
) -> BatchResult:
    """Classify up to 50 files, or trigger a synthetic burst simulation."""
    if synthetic_burst and not files:
        results = _run_synthetic_burst(synthetic_burst)
    else:
        if len(files) > 50:
            raise HTTPException(status_code=400, detail="Maximum 50 files per batch")
        results = []
        for f in files:
            data = await f.read()
            results.append(run_pipeline(f.filename or "unknown", data))

    latencies = [r.latency_ms for r in results]
    p95 = float(np.percentile(latencies, 95)) if latencies else 0.0

    return BatchResult(
        results=results,
        total=len(results),
        queue_depth=len(store.get_review_queue()),
        native_pdf_count=sum(1 for r in results if r.extraction_path == "native_pdf"),
        ocr_count=sum(1 for r in results if r.extraction_path == "ocr"),
        docx_count=sum(1 for r in results if r.extraction_path == "docx"),
        failed_count=sum(1 for r in results if r.extraction_path == "failed"),
        tier1_count=sum(1 for r in results if r.tier == 1),
        tier2_count=sum(1 for r in results if r.tier == 2),
        auto_route_count=sum(1 for r in results if r.route_decision == "auto_route"),
        human_review_count=sum(1 for r in results if r.route_decision == "human_review"),
        p95_latency_ms=p95,
    )


def _run_synthetic_burst(n: int) -> list[ClassifyResponse]:
    """Generate n synthetic documents and run them through the pipeline."""
    from scripts.generate_corpus import generate_document_text

    n = min(n, 100)
    results = []
    for i in range(n):
        cat = CATEGORIES[i % len(CATEGORIES)]
        text = generate_document_text(cat, seed=i + 9999)
        # Encode as bytes (simulate a plain-text upload)
        data = text.encode()
        filename = f"synthetic_{i:04d}_{cat.replace(' ', '_').replace('/', '_')}.txt"
        results.append(run_pipeline(filename, data))
    return results


@app.post("/api/cases")
async def create_case_via_classify(file: UploadFile = File(...)) -> dict:
    """Alias: classify and return case record."""
    result = await classify_single(file)
    return result.model_dump()


@app.get("/api/cases")
async def list_cases() -> list[dict]:
    return [c.model_dump() for c in store.list_cases()]


@app.get("/api/review-queue")
async def get_review_queue() -> list[dict]:
    return [i.model_dump() for i in store.get_review_queue()]


@app.post("/api/review-queue/{item_id}/decide")
async def decide_review(item_id: str, decision: ReviewDecision) -> dict:
    label = store.decide_review_item(
        item_id=item_id,
        action=decision.action,
        corrected_class=decision.corrected_class,
        reviewer=decision.reviewer,
        note=decision.note,
        prompt_hash=None,
        policy_version=POLICY_VERSION,
    )
    if label is None:
        raise HTTPException(status_code=404, detail="Review item not found or already decided")
    return label.model_dump()


@app.get("/api/review-queue/verified")
async def list_verified() -> list[dict]:
    return [v.model_dump() for v in store.list_verified_labels()]


@app.get("/api/evals", response_model=EvalMetrics)
async def get_evals() -> EvalMetrics:
    """Return locked holdout eval metrics from baseline.json."""
    import json
    from pathlib import Path

    baseline_path = Path(__file__).resolve().parents[1] / "evals" / "holdout_baseline.json"
    if not baseline_path.exists():
        raise HTTPException(
            status_code=503,
            detail="Holdout baseline not yet generated. Run `python scripts/generate_corpus.py` first.",
        )
    data = json.loads(baseline_path.read_text())
    return EvalMetrics(**data)


@app.post("/api/evals/simulate-thresholds", response_model=ThresholdSimResponse)
async def simulate_thresholds(req: ThresholdSimRequest) -> ThresholdSimResponse:
    """Recompute coverage/accuracy/review-load for custom thresholds against holdout."""
    import json
    from pathlib import Path

    from backend.categories import CATEGORIES

    baseline_path = Path(__file__).resolve().parents[1] / "evals" / "holdout_predictions.json"
    if not baseline_path.exists():
        raise HTTPException(
            status_code=503,
            detail="Holdout predictions not yet generated.",
        )

    preds = json.loads(baseline_path.read_text())
    HIGH_RISK = {
        "Employee Grievance",
        "Compliance Report",
        "Employment Tribunal Notice",
        "Disciplinary / HR Case",
    }

    custom = {**THRESHOLDS, **req.thresholds}
    total = len(preds)
    auto_routed = 0
    auto_correct = 0
    missed_hr = 0
    per_class_auto: dict[str, list] = {c: [] for c in CATEGORIES}

    for p in preds:
        cls = p["predicted_class"]
        score = p["calibrated_score"]
        true_cls = p["true_class"]
        thresh = custom.get(cls, 0.90)
        if score >= thresh:
            auto_routed += 1
            if cls == true_cls:
                auto_correct += 1
            if true_cls in HIGH_RISK and cls != true_cls:
                missed_hr += 1
            if cls in per_class_auto:
                per_class_auto[cls].append(1)
        else:
            if cls in per_class_auto:
                per_class_auto[cls].append(0)

    coverage = auto_routed / total if total else 0.0
    accuracy = auto_correct / auto_routed if auto_routed else 0.0
    daily_review = int((1 - coverage) * 2000)

    per_class_coverage = {c: sum(v) / len(v) if v else 0.0 for c, v in per_class_auto.items()}

    return ThresholdSimResponse(
        auto_route_coverage=round(coverage, 4),
        auto_route_accuracy=round(accuracy, 4),
        missed_high_risk=missed_hr,
        daily_human_review_volume=daily_review,
        per_class_coverage=per_class_coverage,
    )

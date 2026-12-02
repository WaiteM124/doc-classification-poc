"""Deterministic offline eval gate.

Two modes:
  1. If holdout_baseline.json exists (produced by scripts/generate_corpus.py),
     run the classification eval against the locked holdout split and check for
     regression vs the committed baseline metrics.
  2. Otherwise fall back to the original template example-dataset check so
     CI stays green before the corpus is generated.

Exits non-zero on regression. Run via `make eval`.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import TypedDict

ROOT = Path(__file__).resolve().parents[1]
HOLDOUT_BASELINE_PATH = ROOT / "evals" / "holdout_baseline.json"
TEMPLATE_BASELINE_PATH = ROOT / "evals" / "baseline.json"
DATASETS_DIR = ROOT / "evals" / "datasets"


class Case(TypedDict):
    id: str
    input: str
    expected: str
    tags: list[str]
    source: str
    licence: str
    predicted: str


def load_cases(directory: Path = DATASETS_DIR) -> list[Case]:
    cases: list[Case] = []
    paths = sorted(directory.glob("*.jsonl"))
    if not paths:
        raise FileNotFoundError(f"no JSONL datasets in {directory}")
    for path in paths:
        for line_no, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            line = raw.strip()
            if not line:
                continue
            item = json.loads(line)
            missing = {"id", "input", "expected", "tags", "source", "licence"} - set(item)
            if missing:
                raise ValueError(f"{path.name}:{line_no} missing fields {sorted(missing)}")
            cases.append(
                {
                    "id": item["id"],
                    "input": item["input"],
                    "expected": item["expected"],
                    "tags": list(item["tags"]),
                    "source": item["source"],
                    "licence": item["licence"],
                    "predicted": "",
                }
            )
    return cases


def predict(case: Case) -> str:
    """Trivial local predictor for template examples."""
    if "uppercase" in case["tags"]:
        return case["input"].upper()
    return case["input"]


def score(cases: list[Case]) -> dict[str, float]:
    if not cases:
        raise ValueError("no eval cases")
    exact = sum(1 for case in cases if case["expected"] == case["predicted"]) / len(cases)
    return {"exact_match": round(exact, 4), "n_cases": float(len(cases))}


def run_holdout_eval() -> int:
    """Run classification eval on locked holdout and check regression."""
    # Re-import here so this only runs if the corpus has been generated
    sys.path.insert(0, str(ROOT))

    from scripts.generate_corpus import run_holdout_eval as _run

    corpus_path = ROOT / "corpus" / "holdout_test" / "corpus.jsonl"
    if not corpus_path.exists():
        print("Holdout corpus not found — run `python scripts/generate_corpus.py` first.")
        print("Falling back to template eval gate.")
        return run_template_eval()

    print("Running holdout classification eval...")
    current = _run()
    baseline = json.loads(HOLDOUT_BASELINE_PATH.read_text())

    regression_metrics = ["macro_f1", "auto_route_coverage", "auto_route_accuracy"]
    # For ECE lower is better (ceiling regression check)
    ceiling_metrics = ["ece_calibrated"]

    regressions: list[str] = []
    for m in regression_metrics:
        base_val = baseline.get(m)
        cur_val = current.get(m)
        if base_val is None or cur_val is None:
            continue
        if cur_val < base_val - 0.005:  # 0.5% tolerance
            regressions.append(f"{m}: {cur_val:.4f} < baseline {base_val:.4f}")

    for m in ceiling_metrics:
        base_val = baseline.get(m)
        cur_val = current.get(m)
        if base_val is None or cur_val is None:
            continue
        if cur_val > base_val + 0.01:  # allow 1% ECE degradation
            regressions.append(f"{m} (ECE): {cur_val:.4f} > baseline {base_val:.4f}")

    print(
        json.dumps(
            {
                "macro_f1": current.get("macro_f1"),
                "ece_raw": current.get("ece_raw"),
                "ece_calibrated": current.get("ece_calibrated"),
                "auto_route_coverage": current.get("auto_route_coverage"),
                "auto_route_accuracy": current.get("auto_route_accuracy"),
                "p95_latency_ms": current.get("p95_latency_ms"),
            },
            indent=2,
        )
    )

    if regressions:
        print("REGRESSION DETECTED:")
        for r in regressions:
            print(f"  {r}")
        return 1

    print("Eval gate passed.")
    return 0


def run_template_eval() -> int:
    """Original template eval (example.jsonl only)."""
    cases = load_cases()
    for case in cases:
        case["predicted"] = predict(case)
    current = score(cases)
    baseline = json.loads(TEMPLATE_BASELINE_PATH.read_text(encoding="utf-8"))
    baseline_metrics = baseline["metrics"]

    regressions: list[str] = []
    for metric, base_value in baseline_metrics.items():
        got = current.get(metric)
        if got is None:
            regressions.append(f"missing metric {metric}")
        elif got < base_value:
            regressions.append(f"{metric}: {got} < baseline {base_value}")

    print(json.dumps({"current": current, "baseline": baseline_metrics}, indent=2))
    if regressions:
        print("REGRESSION:")
        for item in regressions:
            print(f"  {item}")
        return 1

    print("Eval gate passed.")
    return 0


def main() -> int:
    if HOLDOUT_BASELINE_PATH.exists():
        return run_holdout_eval()
    return run_template_eval()


if __name__ == "__main__":
    raise SystemExit(main())

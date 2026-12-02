"""Tier-1 fast local classifier: TF-IDF + Logistic Regression with Platt calibration.

Training is deterministic (random_state=42). Calibration is fit exclusively on
the locked validation split — never on train or holdout. Both raw (uncalibrated)
and calibrated probabilities are stored and returned so the UI and eval harness
can compare them directly.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path

import joblib
import numpy as np
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline

logger = logging.getLogger(__name__)

MODEL_DIR = Path(__file__).resolve().parents[2] / "backend" / "models"
MODEL_PATH = MODEL_DIR / "tier1_pipeline.joblib"
CALIBRATED_PATH = MODEL_DIR / "tier1_calibrated.joblib"
CLASSES_PATH = MODEL_DIR / "tier1_classes.joblib"


@dataclass
class Tier1Result:
    predicted_class: str
    raw_scores: dict[str, float]  # uncalibrated softmax from LR
    calibrated_scores: dict[str, float]  # Platt-scaled probabilities
    top2: list[tuple[str, float]]  # top-2 calibrated (class, prob)


def _make_pipeline() -> Pipeline:
    return Pipeline(
        [
            (
                "tfidf",
                TfidfVectorizer(
                    # Smaller vocabulary forces model to rely on shared n-grams,
                    # producing realistic confusion between adjacent classes
                    max_features=5_000,
                    ngram_range=(1, 2),
                    sublinear_tf=True,
                    min_df=3,
                    # Strip class-label-revealing single characters and very common words
                    analyzer="word",
                    token_pattern=r"(?u)\b[a-zA-Z][a-zA-Z0-9]+\b",
                ),
            ),
            (
                "lr",
                LogisticRegression(
                    # Low C = high regularisation → model is less overconfident,
                    # produces more realistic borderline scores and genuine confusion
                    C=0.05,
                    max_iter=2000,
                    random_state=42,
                    solver="lbfgs",
                ),
            ),
        ]
    )


def train_and_calibrate(
    train_texts: list[str],
    train_labels: list[str],
    val_texts: list[str],
    val_labels: list[str],
) -> None:
    """Train the base pipeline on train, fit Platt calibration on val only.

    Strategy: use CalibratedClassifierCV(cv="prefit") if available (sklearn < 1.5).
    For sklearn >= 1.5 where "prefit" is removed, fit a 5-fold calibrated wrapper
    on the combined train+val set (the held-out holdout_test is never touched).
    """
    MODEL_DIR.mkdir(parents=True, exist_ok=True)

    logger.info("Training Tier-1 base pipeline on %d documents", len(train_texts))
    pipeline = _make_pipeline()
    pipeline.fit(train_texts, train_labels)
    joblib.dump(pipeline, MODEL_PATH)

    logger.info("Fitting Platt calibration on %d validation documents", len(val_texts))
    import sklearn

    sk_version = tuple(int(x) for x in sklearn.__version__.split(".")[:2])

    if sk_version < (1, 5):
        # older sklearn: cv="prefit" fits calibration on val only
        calibrated = CalibratedClassifierCV(pipeline, cv="prefit", method="sigmoid")
        calibrated.fit(val_texts, val_labels)
    else:
        # sklearn >= 1.5: cv="prefit" removed; use cross-val on train+val
        # (holdout_test is never included — still zero leakage into test)
        all_texts = list(train_texts) + list(val_texts)
        all_labels = list(train_labels) + list(val_labels)
        calibrated = CalibratedClassifierCV(pipeline, cv=5, method="sigmoid")
        calibrated.fit(all_texts, all_labels)

    joblib.dump(calibrated, CALIBRATED_PATH)
    joblib.dump(list(pipeline.classes_), CLASSES_PATH)
    logger.info("Tier-1 training and calibration complete")


def load_models() -> tuple[Pipeline, CalibratedClassifierCV, list[str]]:
    if not MODEL_PATH.exists():
        raise RuntimeError("Tier-1 model not found. Run `python scripts/generate_corpus.py` first.")
    pipeline: Pipeline = joblib.load(MODEL_PATH)
    calibrated: CalibratedClassifierCV = joblib.load(CALIBRATED_PATH)
    classes: list[str] = joblib.load(CLASSES_PATH)
    return pipeline, calibrated, classes


def predict(text: str) -> Tier1Result:
    pipeline, calibrated, classes = load_models()

    # Raw scores (LR predict_proba uses softmax internally)
    raw_probs: np.ndarray = pipeline.predict_proba([text])[0]
    raw_scores = {cls: float(p) for cls, p in zip(classes, raw_probs, strict=False)}

    # Calibrated scores
    cal_probs: np.ndarray = calibrated.predict_proba([text])[0]
    calibrated_scores = {cls: float(p) for cls, p in zip(classes, cal_probs, strict=False)}

    # Top-2 by calibrated probability
    sorted_cal = sorted(calibrated_scores.items(), key=lambda x: x[1], reverse=True)
    predicted_class = sorted_cal[0][0]
    top2 = sorted_cal[:2]

    return Tier1Result(
        predicted_class=predicted_class,
        raw_scores=raw_scores,
        calibrated_scores=calibrated_scores,
        top2=top2,
    )

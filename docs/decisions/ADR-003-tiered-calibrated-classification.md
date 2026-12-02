# ADR-003: Tiered calibrated classification architecture

**Status:** Accepted
**Date:** 2026-12-02

---

## Context

Document classification for regulated business workflows requires both speed and trustworthy confidence scores. A single LLM call per document is accurate but slow and expensive at volume. A pure local ML model is fast but hard to calibrate for borderline decisions. High-risk document categories (employment tribunals, grievances) demand fail-closed routing when confidence is insufficient.

## Decision

Use a two-tier pipeline:

**Tier 1 — Fast local classifier:** TF-IDF feature extraction with Logistic Regression trained on the synthetic `train` split (720 docs). Platt scaling / temperature calibration is fit exclusively on the locked `validation` split (240 docs, 20/class) and never touches the holdout. Both raw (uncalibrated) and calibrated probabilities are stored and surfaced to the UI and eval harness so they can be directly compared.

**Tier 2 — LLM escalation interface:** A clean adapter interface backed by a deterministic offline mock provider by default (zero cost, no cloud keys required for CI or Vercel). An optional live Amazon Bedrock / Anthropic mode is activated via environment variables. Tier 2 is triggered only when the Tier-1 calibrated score falls below the class-specific policy threshold. It returns predicted class, top-2 alternatives, and a concise rationale.

**Per-class policy thresholds** are set by error cost:
- High-risk (≥ 0.95): Employee Grievance, Compliance Report, Employment Tribunal Notice, Disciplinary / HR Case
- Lower-risk (≥ 0.85): Invoice, Policy Query, General Correspondence
- Standard (≥ 0.90): remaining five classes

Missing policy config or a score below threshold always routes to Human Review; the system never auto-routes in an ambiguous or config-absent state.

## Alternatives considered

- **LLM-only pipeline:** accurate but costly and slow at batch scale; makes calibration harder to verify.
- **Local model only:** fast and cheap but no mechanism to escalate borderline or genuinely ambiguous documents; no rationale for reviewers.
- **Fixed global threshold:** simpler but cannot reflect the asymmetric cost of mis-routing high-risk HR and compliance documents versus low-risk general correspondence.

## Consequences

- Tier-1 inference is deterministic and offline; CI and Vercel preview deploys need no cloud credentials.
- Calibration must be re-fit whenever the training corpus changes; the eval gate checks ECE on holdout.
- Per-class threshold config is versioned (`policy_version`) and included in the idempotency key so a threshold change produces a new case record rather than silently re-routing an existing one.

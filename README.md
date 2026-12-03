# Document Classification POC

A production-grade proof of concept that automatically classifies business documents into 12 categories using a tiered calibrated ML pipeline with per-class policy gating, idempotent case management, and a human review queue.

**Live demo:** https://doc-classification-poc.vercel.app

All documents and training data are 100% synthetic. No real client names, no PII, no confidential references anywhere in the codebase.

---

## Actual holdout eval metrics

Measured on the locked 240-document synthetic holdout split (never trained or tuned on):

| Metric | Value |
|---|---|
| Macro F1 | **0.9463** |
| ECE (raw, uncalibrated) | 0.7866 |
| ECE (calibrated, Platt) | **0.0928** — 8.5× improvement |
| Auto-route coverage | 51.3% |
| Auto-routed accuracy | **100%** (fail-closed thresholds working) |
| Holdout corpus | 240 documents, 20 per class |

Top confusion pairs (expected, by design):
- `Disciplinary / HR Case` → `Employee Grievance` (5 docs)
- `Employment Tribunal Notice` → `Disciplinary / HR Case` (3 docs)
- `Supplier Agreement` → `Contract` (2 docs)

---

## Architecture overview

### 12 document categories

`Contract`, `Invoice`, `Employee Grievance`, `Policy Query`, `Compliance Report`, `Health & Safety Incident`, `Disciplinary / HR Case`, `Employment Tribunal Notice`, `Client Onboarding / KYC`, `Insurance Certificate`, `Supplier Agreement`, `General Correspondence`

### Tiered classification pipeline

**Tier 1 (fast local):** TF-IDF + Logistic Regression trained on 720 synthetic documents, with Platt calibration fit exclusively on the locked 240-document validation split. Stores both raw and calibrated probabilities.

**Tier 2 (LLM escalation):** Clean adapter interface (Amazon Bedrock + direct Anthropic API + deterministic offline mock). Triggered only when Tier-1 calibrated confidence falls below the class-specific policy threshold. Returns predicted class, top-2 alternatives, and a concise rationale.

**Per-class policy thresholds (fail-closed):**
- High-risk (≥ 0.95): `Employee Grievance`, `Compliance Report`, `Employment Tribunal Notice`, `Disciplinary / HR Case`
- Standard (≥ 0.90): `Contract`, `Health & Safety Incident`, `Client Onboarding / KYC`, `Insurance Certificate`, `Supplier Agreement`
- Lower-risk (≥ 0.85): `Invoice`, `Policy Query`, `General Correspondence`

Missing policy config or score below threshold always routes to Human Review — never auto-routed.

### Idempotent case management

Idempotency key: `sha256(file_bytes) + ":" + policy_version`. Replaying the same document returns `duplicate_prevented: true` with the original `case_id` — no duplicate write.

---

## Deployment

### Vercel (self-contained, no external backend needed)

The app runs entirely from Next.js Route Handlers — no separate backend service or `NEXT_PUBLIC_API_URL` required. Opening the Vercel preview URL works immediately with no configuration.

**Route Handlers inside `frontend/app/api/`:**
- `POST /api/classify` — single-file upload
- `POST /api/classify/batch` — up to 50 files or synthetic burst simulation
- `GET /api/cases` — list case records
- `GET /api/review-queue` — pending review items
- `POST /api/review-queue/[id]/decide` — confirm or correct a prediction
- `GET /api/review-queue/verified` — verified label store
- `GET /api/evals` — locked holdout metrics (from `public/holdout_baseline.json`)
- `POST /api/evals/simulate-thresholds` — recompute coverage/accuracy for custom thresholds

The TypeScript classifier (`frontend/lib/classifier.ts`) loads `model_weights.json` from `frontend/public/` and runs TF-IDF + LR inference with temperature-scaled Platt approximation natively in Node.js.

**Vercel project settings:** Root Directory = `frontend`.

### Local development

```bash
# Python dependencies
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"

# Generate corpus, train model, run holdout eval (once)
python scripts/generate_corpus.py

# Backend (Python FastAPI — still works for local dev)
uvicorn backend.main:app --reload --port 8000

# Frontend (Next.js — same-origin /api/* routes, no backend URL needed)
cd frontend && npm install && npm run dev
# Open http://localhost:3000

# Tests
pytest -q

# Eval gate
python evals/run_offline.py

# Frontend typecheck + production build
cd frontend && npm run build
```

Set `NEXT_PUBLIC_API_URL=http://localhost:8000` only if you want the frontend to call the Python backend instead of its own Route Handlers.

---

## Repository layout

| Path | Role |
|---|---|
| `backend/` | Python pipeline: extraction router, Tier-1/2 classifiers, policy engine, FastAPI routes |
| `frontend/` | Next.js 14 app with TypeScript Route Handlers and Tailwind v4 UI |
| `frontend/public/` | `model_weights.json`, `holdout_baseline.json`, `holdout_predictions.json` |
| `scripts/generate_corpus.py` | Deterministic 1,200-doc corpus generator, model trainer, eval runner |
| `backend/models/` | Committed TF-IDF + LR artefacts (~3 MB) |
| `evals/` | Offline eval harness, baseline JSON, predictions JSON |
| `corpus/` | Generated at runtime — not committed (`.gitignore`) |
| `docs/decisions/` | ADR-001–004 |
| `tests/` | 37 unit + integration tests (extraction, policy, idempotency, review queue, PII redaction) |

---

## Langfuse tracing

The pipeline emits structured traces to [Langfuse](https://langfuse.com) when `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are set. When keys are absent (CI, local dev) all calls no-op silently — `trace_id` is still returned in every `/api/classify` response.

**PII is stripped before any data reaches Langfuse.** The `redactPii` function masks emails, UK phone numbers, UK National Insurance numbers, postcodes, and currency amounts. Raw document text is never sent.

Each document classification emits:
- One **trace** (`document-classification`, tagged with predicted class, routing decision, tier)
- Child **spans** for `extract`, `tier1_classify`, `calibrate`, `tier2_escalate` (when triggered), `policy_gate`, `route`
- **Scores**: `calibrated_confidence` (float) and `auto_routed` (1/0)

Human Review Queue decisions emit a `human-review-feedback` trace with a `human_verified` score (1 for confirm, 0 for override).

Environment variables (never commit real keys):

```
LANGFUSE_PUBLIC_KEY=pk-lf-...
LANGFUSE_SECRET_KEY=sk-lf-...
LANGFUSE_BASE_URL=https://cloud.langfuse.com   # EU default; change for self-hosted
```

The Live Triage card shows a compact **Trace ID** pill (copy button) and a **Langfuse: Live / Local** badge so it's immediately visible in a demo.

---

## CI

| Workflow | What it does |
|---|---|
| `lint-and-test` | ruff, mypy, pytest, frontend `npm run build` |
| `eval-gate` | Generates corpus, trains model, runs locked holdout eval, fails on regression |
| `codeql` | CodeQL Python analysis |
| `security` | pip-audit |

---

## ADRs

- [ADR-001](docs/decisions/ADR-001-use-ai-project-template.md) — use the ai-project-template standards
- [ADR-002](docs/decisions/ADR-002-template-platform-defaults.md) — platform defaults
- [ADR-003](docs/decisions/ADR-003-tiered-calibrated-classification.md) — tiered calibrated classification
- [ADR-004](docs/decisions/ADR-004-vercel-deployable-architecture.md) — Vercel-deployable architecture

---

## Licence

[MIT](LICENSE) © 2026 Miles Waite

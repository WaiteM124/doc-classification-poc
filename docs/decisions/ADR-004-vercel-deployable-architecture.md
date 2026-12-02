# ADR-004: Vercel-deployable architecture

**Status:** Accepted
**Date:** 2026-12-02

---

## Context

The POC needs a shareable preview URL reachable by stakeholders without infrastructure provisioning. The backend must run locally via `uvicorn` for development and in Vercel serverless functions for preview and production. The frontend must be a modern React application that builds cleanly with no server-side requirements beyond static assets.

## Decision

**Backend:** FastAPI application structured so that each API route module is importable as a standalone ASGI app. Vercel's Python runtime (via `vercel.json` `builds` config) exposes each `api/*.py` file as a serverless function. The same code runs locally with `uvicorn backend.main:app`. Heavy artefacts (trained TF-IDF + LR model, calibration parameters) are serialised to `backend/models/` at build time and loaded at cold-start via `joblib`; they are committed to the repository so no training step is needed in Vercel's build.

**Frontend:** Next.js 14 (App Router) with TypeScript and Tailwind CSS, output mode `standalone`, configured in `vercel.json` so Vercel builds and serves it automatically. API calls from the frontend proxy to `/api/*` routes on the same origin, so no CORS configuration is required in production.

**CI/CD:** GitHub Actions `lint-and-test` and `eval-gate` workflows remain unchanged. Vercel's GitHub integration provides automatic preview deploys on every PR and production deploys on merge to `main`.

**Offline-first by default:** All cloud integrations (Bedrock, Anthropic API) are gated behind environment variables. When those variables are absent the system uses deterministic offline mocks, so CI and Vercel preview deployments cost £0 and require no cloud credentials.

## Alternatives considered

- **Separate FastAPI service on Railway / Render:** decoupled but requires a second service, CORS config, and env var management across two platforms.
- **Next.js API routes only (no FastAPI):** avoids the Python runtime on Vercel but loses the ability to run the full ML pipeline locally with standard Python tooling.
- **Docker-only deployment:** works locally and on any VPS but loses the shareable preview URL that makes Vercel useful for stakeholder demos.

## Consequences

- Model artefacts (~2–5 MB) are committed to the repository. This is acceptable for a POC corpus of 1,200 synthetic documents.
- Vercel Python functions have a 50 MB compressed limit; the TF-IDF vocabulary and LR weights for 12 classes over a ~5 k-token vocabulary fit well within this.
- Cold-start latency for the first request to a serverless function may be 1–3 s; subsequent requests within the warm window are fast. The SLA target of p95 < 30 s for batch operations is unaffected.
- The `eval-gate` CI step must re-run training and calibration to verify no data leakage; committed model artefacts are overwritten by the eval harness each run to ensure consistency.

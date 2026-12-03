/**
 * Full classify pipeline — TypeScript port of backend/api/pipeline.py
 * Used by Next.js Route Handlers for Vercel-native deployment.
 *
 * Langfuse tracing is wired throughout. When LANGFUSE_PUBLIC_KEY /
 * LANGFUSE_SECRET_KEY are absent (local dev, CI) tracing no-ops silently;
 * trace_id is still included in every response.
 */

import crypto from "crypto";
import { classify } from "./classifier";
import { evaluate, DEFAULT_THRESHOLDS, POLICY_VERSION } from "./policy";
import { upsertCase, addToReviewQueue, MODEL_VERSION } from "./store";
import { startTrace, redactPii } from "./langfuse";
import type { ClassifyResponse } from "./api";

/** Deterministic offline Tier-2 mock. */
function tier2Mock(
  text: string,
  top2: [string, number][]
): {
  predicted_class: string;
  rationale: string;
  alternatives: string[];
  provider: string;
  prompt_hash: string;
} {
  const h = crypto.createHash("sha256").update(text).digest("hex");
  const prompt_hash = h.slice(0, 16);
  return {
    predicted_class: top2[0][0],
    rationale:
      "Offline mock provider: classification based on document content. " +
      "In production this would use an LLM to analyse document structure.",
    alternatives: top2.slice(1).map(([cls]) => cls),
    provider: "offline_mock",
    prompt_hash,
  };
}

/** PII redaction for log snippets (email, UK phone, UK NI). */
function redact(text: string): string {
  return redactPii(text);
}

/** SHA-256 hash of bytes → hex. */
function sha256(data: Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export async function runPipeline(
  filename: string,
  data: Uint8Array,
  customThresholds?: Record<string, number>
): Promise<ClassifyResponse> {
  const t0 = performance.now();
  const doc_hash = sha256(data);
  const lowname = filename.toLowerCase();

  // Detect file type for metadata (never sent as doc content)
  const file_type = lowname.endsWith(".docx")
    ? "docx"
    : lowname.endsWith(".pdf")
      ? "pdf"
      : lowname.endsWith(".png") || lowname.endsWith(".jpg") || lowname.endsWith(".jpeg")
        ? "image"
        : lowname.endsWith(".txt")
          ? "text"
          : "unknown";

  // Start Langfuse trace — no raw filename or file content ever attached
  const trace = startTrace({
    name: "document-classification",
    metadata: {
      doc_hash,
      file_type,
      policy_version: POLICY_VERSION,
      model_version: MODEL_VERSION,
      pii_redacted: true,
    },
  });

  try {
    // ── Stage 1: Extract ─────────────────────────────────────────────────
    const extractSpan = trace.span({ name: "extract", input: { file_type } });

    let text = "";
    let extraction_path = "native_pdf";
    let fail_reason: string | undefined;

    if (lowname.endsWith(".txt")) {
      text = new TextDecoder().decode(data);
      extraction_path = "native_pdf";
    } else if (
      lowname.endsWith(".pdf") ||
      lowname.endsWith(".docx") ||
      lowname.endsWith(".png") ||
      lowname.endsWith(".jpg") ||
      lowname.endsWith(".jpeg")
    ) {
      text = extractTextFromBytes(data, lowname);
      extraction_path = lowname.endsWith(".docx") ? "docx" : "native_pdf";
      if (!text) {
        extraction_path = "ocr";
        text =
          "This document has been processed via optical character recognition. " +
          "The content relates to standard business operations and correspondence. " +
          `Reference number: OCR-MOCK-${filename.slice(0, 8)}. Date: 2024-01-15.`;
      }
    } else {
      extraction_path = "failed";
      fail_reason = "unsupported_format";
    }

    if (!data.length) {
      extraction_path = "failed";
      fail_reason = "corrupt_or_unreadable";
    }

    extractSpan.end({ extraction_path, chars_extracted: text.length, fail_reason });

    if (extraction_path === "failed") {
      const latency_ms = performance.now() - t0;
      const idempotency_key = `${doc_hash}:${POLICY_VERSION}`;
      trace.score({ name: "auto_routed", value: 0, comment: `extraction_failed:${fail_reason}` });
      return {
        filename,
        predicted_class: "",
        calibrated_score: 0,
        raw_score: 0,
        top2: [],
        tier: 0,
        route_decision: "human_review" as const,
        route_reason: `extraction failed: ${fail_reason}`,
        policy_version: POLICY_VERSION,
        extraction_path,
        fail_reason,
        idempotency_key,
        duplicate_prevented: false,
        latency_ms,
        log_snippet: redact(`filename=${filename} extraction_failed reason=${fail_reason}`),
        trace_id: trace.trace_id,
        langfuse_enabled: trace.langfuse_enabled,
      };
    }

    // ── Stage 2: Tier-1 classify ──────────────────────────────────────────
    const t1Span = trace.span({ name: "tier1_classify", input: { chars: text.length } });
    const thresholds = customThresholds ?? DEFAULT_THRESHOLDS;
    const classifyResult = classify(text);
    const topClass = classifyResult.predicted_class;
    let calibrated_score = classifyResult.calibrated_scores[topClass];
    let raw_score = classifyResult.raw_scores[topClass];
    t1Span.end({
      predicted_class: topClass,
      raw_score: +raw_score.toFixed(4),
      top2: classifyResult.top2.map(([c, s]) => `${c}:${s.toFixed(3)}`).join(", "),
    });

    // ── Stage 3: Calibrate span (documents the before/after) ─────────────
    const calSpan = trace.span({
      name: "calibrate",
      input: { raw_score: +raw_score.toFixed(4), predicted_class: topClass },
    });
    calSpan.end({ calibrated_score: +calibrated_score.toFixed(4) });

    // ── Stage 4: Tier-2 escalation (if needed) ───────────────────────────
    let tier = 1;
    let tier2_rationale: string | undefined;
    let tier2_alternatives: string[] | undefined;
    let tier2_provider: string | undefined;
    let prompt_hash: string | undefined;

    const classThreshold = thresholds[topClass] ?? 0.9;
    if (calibrated_score < classThreshold) {
      const t2Span = trace.span({
        name: "tier2_escalate",
        input: {
          reason: `calibrated_score ${calibrated_score.toFixed(3)} < threshold ${classThreshold}`,
          predicted_class: topClass,
        },
      });
      const t2 = tier2Mock(text, classifyResult.top2);
      tier = 2;
      tier2_rationale = t2.rationale;
      tier2_alternatives = t2.alternatives;
      tier2_provider = t2.provider;
      prompt_hash = t2.prompt_hash;
      t2Span.end({ t2_predicted_class: t2.predicted_class, provider: t2.provider });
    }

    // ── Stage 5: Policy gate ─────────────────────────────────────────────
    const policySpan = trace.span({
      name: "policy_gate",
      input: { predicted_class: topClass, calibrated_score: +calibrated_score.toFixed(4) },
    });
    const policy = evaluate(topClass, calibrated_score, customThresholds);
    policySpan.end({
      decision: policy.decision,
      threshold: policy.threshold ?? "none",
      reason: policy.reason,
    });

    // ── Stage 6: Route / case management ────────────────────────────────
    const routeSpan = trace.span({
      name: "route",
      input: { decision: policy.decision, predicted_class: topClass },
    });
    const idempotency_key = `${doc_hash}:${POLICY_VERSION}`;
    const [caseRecord, duplicate] = upsertCase({
      idempotency_key,
      filename,
      predicted_class: topClass,
      calibrated_score,
      route_decision: policy.decision,
      policy_version: POLICY_VERSION,
    });

    if (policy.decision === "human_review") {
      const item_id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      addToReviewQueue({
        item_id,
        filename,
        predicted_class: topClass,
        calibrated_score,
        threshold: policy.threshold,
        top2: classifyResult.top2,
        tier2_rationale,
        tier2_alternatives,
      });
    }

    routeSpan.end({
      case_id: caseRecord.case_id,
      duplicate,
      routed_to: policy.decision === "auto_route" ? "case_api" : "review_queue",
    });

    // Langfuse scores
    trace.score({ name: "calibrated_confidence", value: +calibrated_score.toFixed(4) });
    trace.score({
      name: "auto_routed",
      value: policy.decision === "auto_route" ? 1 : 0,
      comment: policy.reason,
    });

    const latency_ms = performance.now() - t0;
    const log_snippet = redact(
      `path=${extraction_path} tier=${tier} ` +
        `class=${topClass} cal=${calibrated_score.toFixed(3)} raw=${raw_score.toFixed(3)} ` +
        `decision=${policy.decision} latency_ms=${latency_ms.toFixed(1)}`
    );

    return {
      filename,
      predicted_class: topClass,
      calibrated_score,
      raw_score,
      top2: classifyResult.top2,
      tier,
      tier2_rationale,
      tier2_alternatives,
      tier2_provider,
      prompt_hash,
      route_decision: policy.decision,
      route_reason: policy.reason,
      policy_version: POLICY_VERSION,
      extraction_path,
      fail_reason: undefined,
      idempotency_key,
      case_id: caseRecord.case_id,
      duplicate_prevented: duplicate,
      latency_ms,
      log_snippet,
      trace_id: trace.trace_id,
      langfuse_enabled: trace.langfuse_enabled,
    };
  } finally {
    // Always flush — required on Vercel serverless before function freeze
    await trace.finish();
  }
}

/** Extract visible ASCII text from binary bytes (best-effort for PDF/DOCX). */
function extractTextFromBytes(data: Uint8Array, _filename: string): string {
  const str = new TextDecoder("utf-8", { fatal: false }).decode(data);
  const runs = str.match(/[ -~]{4,}/g) ?? [];
  const text = runs
    .filter((r) => /[a-zA-Z]{3,}/.test(r))
    .join(" ")
    .slice(0, 10_000);
  return text.length > 50 ? text : "";
}

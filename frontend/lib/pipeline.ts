/**
 * Full classify pipeline — TypeScript port of backend/api/pipeline.py
 * Used by Next.js Route Handlers for Vercel-native deployment.
 */

import crypto from "crypto";
import { classify } from "./classifier";
import { evaluate, DEFAULT_THRESHOLDS, POLICY_VERSION } from "./policy";
import {
  upsertCase,
  addToReviewQueue,
  MODEL_VERSION,
} from "./store";
import type { ClassifyResponse } from "./api";

/** Deterministic offline Tier-2 mock. */
function tier2Mock(text: string, top2: [string, number][]): {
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

/** PII redaction (email, UK phone, UK NI). */
function redact(text: string): string {
  return text
    .replace(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/gi, "[EMAIL REDACTED]")
    .replace(
      /(?<!\d)(\+44[\s\-]?\d{2,4}[\s\-]?\d{3,4}[\s\-]?\d{3,4}|0\d{3,4}[\s\-]?\d{3,4}[\s\-]?\d{3,4})(?!\d)/gi,
      "[PHONE REDACTED]"
    )
    .replace(/\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/gi, "[NI REDACTED]");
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

  // Stage 1: Extract text
  // For the TypeScript path we treat all uploads as plain text extraction
  // (PDF/DOCX binary parsing is handled by the Python backend for local dev).
  // On Vercel we extract visible text from plain text / small text files,
  // and return OCR path for binary formats.
  let text = "";
  let extraction_path = "native_pdf";
  let fail_reason: string | undefined;

  const lowname = filename.toLowerCase();
  if (lowname.endsWith(".txt")) {
    text = new TextDecoder().decode(data);
    extraction_path = "native_pdf"; // treat as plain text
  } else if (lowname.endsWith(".pdf") || lowname.endsWith(".docx") ||
             lowname.endsWith(".png") || lowname.endsWith(".jpg") ||
             lowname.endsWith(".jpeg")) {
    // Try to extract visible text from the bytes
    text = extractTextFromBytes(data, lowname);
    extraction_path = lowname.endsWith(".docx") ? "docx" : "native_pdf";
    if (!text) {
      extraction_path = "ocr";
      // Use offline OCR mock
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

  if (extraction_path === "failed") {
    const latency_ms = performance.now() - t0;
    const idempotency_key = `${sha256(data)}:${POLICY_VERSION}`;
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
    };
  }

  // Stage 2: Tier-1 classification
  const thresholds = customThresholds ?? DEFAULT_THRESHOLDS;
  const result = classify(text);
  const topClass = result.predicted_class;
  let calibrated_score = result.calibrated_scores[topClass];
  let raw_score = result.raw_scores[topClass];
  let tier = 1;
  let tier2_rationale: string | undefined;
  let tier2_alternatives: string[] | undefined;
  let tier2_provider: string | undefined;
  let prompt_hash: string | undefined;

  // Stage 3: Tier-2 escalation
  const classThreshold = thresholds[topClass] ?? 0.9;
  if (calibrated_score < classThreshold) {
    const t2 = tier2Mock(text, result.top2);
    tier = 2;
    tier2_rationale = t2.rationale;
    tier2_alternatives = t2.alternatives;
    tier2_provider = t2.provider;
    prompt_hash = t2.prompt_hash;
  }

  // Stage 4: Policy gate
  const policy = evaluate(topClass, calibrated_score, customThresholds);

  // Stage 5: Case management
  const idempotency_key = `${sha256(data)}:${POLICY_VERSION}`;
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
      top2: result.top2,
      tier2_rationale,
      tier2_alternatives,
    });
  }

  const latency_ms = performance.now() - t0;
  const log_snippet = redact(
    `filename=${filename} path=${extraction_path} tier=${tier} ` +
    `class=${topClass} cal=${calibrated_score.toFixed(3)} raw=${raw_score.toFixed(3)} ` +
    `decision=${policy.decision} latency_ms=${latency_ms.toFixed(1)}`
  );

  return {
    filename,
    predicted_class: topClass,
    calibrated_score,
    raw_score,
    top2: result.top2,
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
  };
}

/** Extract visible ASCII text from binary bytes (best-effort for PDF/DOCX). */
function extractTextFromBytes(data: Uint8Array, filename: string): string {
  const str = new TextDecoder("utf-8", { fatal: false }).decode(data);
  // Extract runs of printable ASCII (at least 4 chars)
  const runs = str.match(/[ -~]{4,}/g) ?? [];
  // Filter out binary junk (lines mostly non-word chars)
  const text = runs
    .filter((r) => /[a-zA-Z]{3,}/.test(r))
    .join(" ")
    .slice(0, 10_000);
  return text.length > 50 ? text : "";
}

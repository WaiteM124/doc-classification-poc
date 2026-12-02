/**
 * In-memory stores for cases, review queue, and verified labels.
 * Server-side only (called from Route Handlers).
 * Reset on serverless cold-start — intentional for Vercel POC.
 */

import { POLICY_VERSION } from "./policy";

export const MODEL_VERSION = "tier1-tfidf-lr-v1";

export interface CaseRecord {
  case_id: string;
  idempotency_key: string;
  filename: string;
  predicted_class: string;
  calibrated_score: number;
  route_decision: string;
  policy_version: string;
  created_at: string;
  duplicate_prevented: boolean;
}

export interface ReviewQueueItem {
  id: string;
  filename: string;
  predicted_class: string;
  calibrated_score: number;
  threshold: number | null;
  top2: [string, number][];
  tier2_rationale?: string;
  tier2_alternatives?: string[];
  created_at: string;
  status: "pending" | "confirmed" | "corrected";
}

export interface VerifiedLabel {
  id: string;
  filename: string;
  original_predicted_class: string;
  verified_class: string;
  action: string;
  reviewer: string;
  model_version: string;
  policy_version: string;
  prompt_hash?: string;
  timestamp: string;
  note?: string;
}

// Singleton store (persists within one serverless function instance / dev session)
const cases = new Map<string, CaseRecord>();
const idempotencyIndex = new Map<string, string>();
const reviewQueue = new Map<string, ReviewQueueItem>();
const verifiedLabels = new Map<string, VerifiedLabel>();

let _counter = 0;
function newId(): string {
  return `${Date.now()}-${++_counter}-${Math.random().toString(36).slice(2, 8)}`;
}

export function upsertCase(params: {
  idempotency_key: string;
  filename: string;
  predicted_class: string;
  calibrated_score: number;
  route_decision: string;
  policy_version: string;
}): [CaseRecord, boolean] {
  const existing = idempotencyIndex.get(params.idempotency_key);
  if (existing) {
    return [cases.get(existing)!, true];
  }
  const case_id = newId();
  const record: CaseRecord = {
    case_id,
    idempotency_key: params.idempotency_key,
    filename: params.filename,
    predicted_class: params.predicted_class,
    calibrated_score: params.calibrated_score,
    route_decision: params.route_decision,
    policy_version: params.policy_version,
    created_at: new Date().toISOString(),
    duplicate_prevented: false,
  };
  cases.set(case_id, record);
  idempotencyIndex.set(params.idempotency_key, case_id);
  return [record, false];
}

export function listCases(): CaseRecord[] {
  return [...cases.values()];
}

export function addToReviewQueue(params: {
  item_id: string;
  filename: string;
  predicted_class: string;
  calibrated_score: number;
  threshold: number | null;
  top2: [string, number][];
  tier2_rationale?: string;
  tier2_alternatives?: string[];
}): ReviewQueueItem {
  const item: ReviewQueueItem = {
    id: params.item_id,
    filename: params.filename,
    predicted_class: params.predicted_class,
    calibrated_score: params.calibrated_score,
    threshold: params.threshold,
    top2: params.top2,
    tier2_rationale: params.tier2_rationale,
    tier2_alternatives: params.tier2_alternatives,
    created_at: new Date().toISOString(),
    status: "pending",
  };
  reviewQueue.set(params.item_id, item);
  return item;
}

export function getReviewQueue(): ReviewQueueItem[] {
  return [...reviewQueue.values()].filter((i) => i.status === "pending");
}

export function decideReviewItem(params: {
  item_id: string;
  action: "confirm" | "correct";
  corrected_class?: string;
  reviewer: string;
  note?: string;
  prompt_hash?: string;
}): VerifiedLabel | null {
  const item = reviewQueue.get(params.item_id);
  if (!item || item.status !== "pending") return null;

  const verified_class =
    params.action === "correct" && params.corrected_class
      ? params.corrected_class
      : item.predicted_class;

  item.status = params.action === "confirm" ? "confirmed" : "corrected";

  const label: VerifiedLabel = {
    id: newId(),
    filename: item.filename,
    original_predicted_class: item.predicted_class,
    verified_class,
    action: params.action,
    reviewer: params.reviewer,
    model_version: MODEL_VERSION,
    policy_version: POLICY_VERSION,
    prompt_hash: params.prompt_hash,
    timestamp: new Date().toISOString(),
    note: params.note,
  };
  verifiedLabels.set(label.id, label);
  return label;
}

export function listVerifiedLabels(): VerifiedLabel[] {
  return [...verifiedLabels.values()];
}

export function resetAll(): void {
  cases.clear();
  idempotencyIndex.clear();
  reviewQueue.clear();
  verifiedLabels.clear();
}

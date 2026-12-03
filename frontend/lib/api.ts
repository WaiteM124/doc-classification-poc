const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "";

export interface ClassifyResponse {
  filename: string;
  predicted_class: string;
  calibrated_score: number;
  raw_score: number;
  top2: [string, number][];
  tier: number;
  tier2_rationale?: string;
  tier2_alternatives?: string[];
  tier2_provider?: string;
  prompt_hash?: string;
  route_decision: string;
  route_reason: string;
  policy_version: string;
  extraction_path: string;
  fail_reason?: string;
  idempotency_key: string;
  case_id?: string;
  duplicate_prevented: boolean;
  latency_ms: number;
  log_snippet: string;
  /** Langfuse trace ID — always present, even when tracing is disabled (local UUID). */
  trace_id: string;
  /** Whether Langfuse is active for this request. */
  langfuse_enabled: boolean;
}

export interface BatchResult {
  results: ClassifyResponse[];
  total: number;
  queue_depth: number;
  native_pdf_count: number;
  ocr_count: number;
  docx_count: number;
  failed_count: number;
  tier1_count: number;
  tier2_count: number;
  auto_route_count: number;
  human_review_count: number;
  p95_latency_ms: number;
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
  status: string;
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

export interface EvalMetrics {
  macro_f1: number;
  per_class_f1: Record<string, number>;
  ece_raw: number;
  ece_calibrated: number;
  auto_route_coverage: number;
  auto_route_accuracy: number;
  p95_latency_ms: number;
  reliability_bins: Array<{
    bin_lower: number;
    bin_upper: number;
    accuracy: number;
    confidence: number;
    count: number;
  }>;
  confusion_highlights: Array<{ true: string; predicted: string; count: number }>;
  n_holdout: number;
  model_version: string;
  policy_version: string;
}

export interface ThresholdSimResponse {
  auto_route_coverage: number;
  auto_route_accuracy: number;
  missed_high_risk: number;
  daily_human_review_volume: number;
  per_class_coverage: Record<string, number>;
}

export async function classifyFile(file: File): Promise<ClassifyResponse> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_BASE}/api/classify`, { method: "POST", body: form });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function classifyBatch(files: File[]): Promise<BatchResult> {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  const res = await fetch(`${API_BASE}/api/classify/batch`, { method: "POST", body: form });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function runSyntheticBurst(n: number): Promise<BatchResult> {
  const form = new FormData();
  form.append("synthetic_burst", String(n));
  const res = await fetch(`${API_BASE}/api/classify/batch`, { method: "POST", body: form });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function getReviewQueue(): Promise<ReviewQueueItem[]> {
  const res = await fetch(`${API_BASE}/api/review-queue`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function decideReview(
  id: string,
  action: "confirm" | "correct",
  correctedClass?: string,
  note?: string
): Promise<VerifiedLabel> {
  const res = await fetch(`${API_BASE}/api/review-queue/${id}/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, corrected_class: correctedClass, note }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function getVerifiedLabels(): Promise<VerifiedLabel[]> {
  const res = await fetch(`${API_BASE}/api/review-queue/verified`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function getEvals(): Promise<EvalMetrics> {
  const res = await fetch(`${API_BASE}/api/evals`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function simulateThresholds(
  thresholds: Record<string, number>
): Promise<ThresholdSimResponse> {
  const res = await fetch(`${API_BASE}/api/evals/simulate-thresholds`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ thresholds }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

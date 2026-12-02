/** Per-class fail-closed policy engine — TypeScript port of backend/policy/engine.py */

export const CATEGORIES = [
  "Contract",
  "Invoice",
  "Employee Grievance",
  "Policy Query",
  "Compliance Report",
  "Health & Safety Incident",
  "Disciplinary / HR Case",
  "Employment Tribunal Notice",
  "Client Onboarding / KYC",
  "Insurance Certificate",
  "Supplier Agreement",
  "General Correspondence",
] as const;

export type Category = (typeof CATEGORIES)[number];

export const POLICY_VERSION = "v1.0.0";

export const DEFAULT_THRESHOLDS: Record<string, number> = {
  "Employee Grievance": 0.95,
  "Compliance Report": 0.95,
  "Employment Tribunal Notice": 0.95,
  "Disciplinary / HR Case": 0.95,
  Invoice: 0.85,
  "Policy Query": 0.85,
  "General Correspondence": 0.85,
  Contract: 0.9,
  "Health & Safety Incident": 0.9,
  "Client Onboarding / KYC": 0.9,
  "Insurance Certificate": 0.9,
  "Supplier Agreement": 0.9,
};

export type RouteDecision = "auto_route" | "human_review";

export interface PolicyResult {
  decision: RouteDecision;
  predicted_class: string;
  threshold: number | null;
  calibrated_score: number;
  policy_version: string;
  reason: string;
}

export function evaluate(
  predictedClass: string,
  calibratedScore: number,
  customThresholds?: Record<string, number>
): PolicyResult {
  const thresholds = customThresholds ?? DEFAULT_THRESHOLDS;
  const threshold = thresholds[predictedClass];

  if (threshold === undefined) {
    return {
      decision: "human_review",
      predicted_class: predictedClass,
      threshold: null,
      calibrated_score: calibratedScore,
      policy_version: POLICY_VERSION,
      reason: `no policy config for class '${predictedClass}'`,
    };
  }

  if (calibratedScore >= threshold) {
    return {
      decision: "auto_route",
      predicted_class: predictedClass,
      threshold,
      calibrated_score: calibratedScore,
      policy_version: POLICY_VERSION,
      reason: `calibrated score ${calibratedScore.toFixed(3)} >= threshold ${threshold.toFixed(2)}`,
    };
  }

  return {
    decision: "human_review",
    predicted_class: predictedClass,
    threshold,
    calibrated_score: calibratedScore,
    policy_version: POLICY_VERSION,
    reason: `calibrated score ${calibratedScore.toFixed(3)} < threshold ${threshold.toFixed(2)}`,
  };
}

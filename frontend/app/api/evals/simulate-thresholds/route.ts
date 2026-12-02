import { NextResponse } from "next/server";
import path from "path";
import fs from "fs";

export const runtime = "nodejs";

const HIGH_RISK = new Set([
  "Employee Grievance",
  "Compliance Report",
  "Employment Tribunal Notice",
  "Disciplinary / HR Case",
]);

const DEFAULT_THRESHOLDS: Record<string, number> = {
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

const CATEGORIES = [
  "Contract", "Invoice", "Employee Grievance", "Policy Query",
  "Compliance Report", "Health & Safety Incident", "Disciplinary / HR Case",
  "Employment Tribunal Notice", "Client Onboarding / KYC",
  "Insurance Certificate", "Supplier Agreement", "General Correspondence",
];

interface Prediction {
  true_class: string;
  predicted_class: string;
  calibrated_score: number;
}

export async function POST(req: Request): Promise<NextResponse> {
  const body = await req.json() as { thresholds?: Record<string, number> };

  const candidates = [
    path.join(process.cwd(), "..", "evals", "holdout_predictions.json"),
    path.join(process.cwd(), "evals", "holdout_predictions.json"),
    path.join(process.cwd(), "public", "holdout_predictions.json"),
  ];

  let preds: Prediction[] = [];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      preds = JSON.parse(fs.readFileSync(p, "utf-8")) as Prediction[];
      break;
    }
  }

  if (!preds.length) {
    return NextResponse.json({ error: "Holdout predictions not available" }, { status: 503 });
  }

  const custom = { ...DEFAULT_THRESHOLDS, ...(body.thresholds ?? {}) };
  const total = preds.length;
  let autoRouted = 0;
  let autoCorrect = 0;
  let missedHR = 0;
  const perClassAuto: Record<string, number[]> = {};
  for (const cat of CATEGORIES) perClassAuto[cat] = [];

  for (const p of preds) {
    const thresh = custom[p.predicted_class] ?? 0.9;
    if (p.calibrated_score >= thresh) {
      autoRouted++;
      if (p.predicted_class === p.true_class) autoCorrect++;
      if (HIGH_RISK.has(p.true_class) && p.predicted_class !== p.true_class) missedHR++;
      if (p.predicted_class in perClassAuto) perClassAuto[p.predicted_class].push(1);
    } else {
      if (p.predicted_class in perClassAuto) perClassAuto[p.predicted_class].push(0);
    }
  }

  const coverage = total > 0 ? autoRouted / total : 0;
  const accuracy = autoRouted > 0 ? autoCorrect / autoRouted : 0;
  const dailyReview = Math.round((1 - coverage) * 2000);

  const perClassCoverage: Record<string, number> = {};
  for (const [cls, vals] of Object.entries(perClassAuto)) {
    perClassCoverage[cls] = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  }

  return NextResponse.json({
    auto_route_coverage: Math.round(coverage * 10000) / 10000,
    auto_route_accuracy: Math.round(accuracy * 10000) / 10000,
    missed_high_risk: missedHR,
    daily_human_review_volume: dailyReview,
    per_class_coverage: perClassCoverage,
  });
}

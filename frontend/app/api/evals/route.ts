import { NextResponse } from "next/server";
import path from "path";
import fs from "fs";

export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  // Look for holdout_baseline.json relative to the app root
  const candidates = [
    path.join(process.cwd(), "..", "evals", "holdout_baseline.json"),
    path.join(process.cwd(), "evals", "holdout_baseline.json"),
    path.join(process.cwd(), "public", "holdout_baseline.json"),
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const data = JSON.parse(fs.readFileSync(p, "utf-8"));
      return NextResponse.json(data);
    }
  }

  return NextResponse.json(
    { error: "Holdout baseline not yet generated. Run python scripts/generate_corpus.py first." },
    { status: 503 }
  );
}

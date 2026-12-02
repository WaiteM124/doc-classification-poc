"use client";
import type { ClassifyResponse } from "@/lib/api";

const STAGES = [
  { label: "Intake", key: "intake" },
  { label: "Extract", key: "extract" },
  { label: "Classify", key: "classify" },
  { label: "Policy Gate", key: "policy" },
  { label: "Case / Queue", key: "case" },
];

function activeStage(r: ClassifyResponse): number {
  if (r.extraction_path === "failed") return 1;
  if (!r.predicted_class) return 2;
  return 4;
}

function stageDetail(r: ClassifyResponse, i: number): string {
  const details = [
    r.filename,
    r.extraction_path === "failed"
      ? `Failed — ${r.fail_reason ?? "unknown"}`
      : `${r.extraction_path} · ${r.tier > 0 ? `Tier ${r.tier}` : ""}`,
    r.predicted_class
      ? `${r.predicted_class} · cal ${(r.calibrated_score * 100).toFixed(1)}%`
      : "—",
    r.route_decision === "auto_route" ? "Auto-routed ✓" : "→ Human Review",
    r.route_decision === "auto_route"
      ? `Case ${(r.case_id ?? "").slice(0, 8)}…${r.duplicate_prevented ? " (dup)" : ""}`
      : "Queued for review",
  ];
  return details[i] ?? "";
}

export function PipelineStepper({ result }: { result: ClassifyResponse }) {
  const active = activeStage(result);
  return (
    <div className="mt-5">
      <div className="flex items-start">
        {STAGES.map((stage, i) => (
          <div key={stage.key} className="flex-1 flex flex-col items-center">
            <div className="flex items-center w-full">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold border-2 z-10 flex-shrink-0 ${
                  i <= active
                    ? "bg-[#5B1F69] border-[#5B1F69] text-white"
                    : "bg-white border-gray-300 text-gray-400"
                }`}
              >
                {i + 1}
              </div>
              {i < STAGES.length - 1 && (
                <div className={`flex-1 h-0.5 ${i < active ? "bg-[#5B1F69]" : "bg-gray-200"}`} />
              )}
            </div>
            <div className="mt-1.5 text-center px-0.5 w-full">
              <p className={`text-[10px] font-semibold ${i <= active ? "text-[#5B1F69]" : "text-gray-400"}`}>
                {stage.label}
              </p>
              <p className="text-[9px] text-gray-400 mt-0.5 leading-tight break-words">
                {stageDetail(result, i)}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

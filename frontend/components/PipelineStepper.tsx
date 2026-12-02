"use client";

import type { ClassifyResponse } from "@/lib/api";

const STAGES = ["Intake", "Extract", "Classify + Calibrate", "Policy Gate", "Case API / Review Queue"];

function getActiveStage(result: ClassifyResponse): number {
  if (!result.predicted_class && result.extraction_path === "failed") return 1;
  if (!result.predicted_class) return 2;
  if (result.tier === 0) return 2;
  return 4;
}

export function PipelineStepper({ result }: { result: ClassifyResponse }) {
  const active = getActiveStage(result);

  const stageDetails = [
    `${result.filename}`,
    result.extraction_path === "failed"
      ? `Failed: ${result.fail_reason ?? "unknown"}`
      : `Path: ${result.extraction_path}`,
    `Tier ${result.tier} · cal: ${result.calibrated_score.toFixed(3)} · raw: ${result.raw_score.toFixed(3)}`,
    `${result.route_decision === "auto_route" ? "Auto-route" : "Human Review"}: ${result.route_reason}`,
    result.route_decision === "auto_route"
      ? `Case ${result.case_id?.slice(0, 8)}…${result.duplicate_prevented ? " (duplicate)" : ""}`
      : "Queued for review",
  ];

  return (
    <div className="mt-4">
      <div className="flex items-start gap-0">
        {STAGES.map((stage, i) => (
          <div key={stage} className="flex-1 flex flex-col items-center">
            <div className="flex items-center w-full">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold border-2 z-10 flex-shrink-0 ${
                  i <= active
                    ? "bg-[#5B1F69] border-[#5B1F69] text-white"
                    : "bg-white border-gray-300 text-gray-400"
                }`}
              >
                {i + 1}
              </div>
              {i < STAGES.length - 1 && (
                <div
                  className={`flex-1 h-0.5 ${i < active ? "bg-[#5B1F69]" : "bg-gray-200"}`}
                />
              )}
            </div>
            <div className="mt-2 text-center px-1">
              <p className={`text-xs font-semibold ${i <= active ? "text-[#5B1F69]" : "text-gray-400"}`}>
                {stage}
              </p>
              <p className="text-[10px] text-gray-500 mt-0.5 leading-tight">{stageDetails[i]}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

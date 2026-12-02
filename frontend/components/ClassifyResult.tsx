"use client";

import { useState } from "react";
import type { ClassifyResponse } from "@/lib/api";
import { Badge, routeVariant } from "./Badge";
import { PipelineStepper } from "./PipelineStepper";

export function ClassifyResult({
  result,
  onReplay,
}: {
  result: ClassifyResponse;
  onReplay?: () => void;
}) {
  const [showTrace, setShowTrace] = useState(false);

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="font-semibold text-lg text-[#1E1B2E]">
              {result.predicted_class || "Extraction Failed"}
            </h3>
            <Badge variant={routeVariant(result.route_decision)}>
              {result.route_decision === "auto_route" ? "Auto-routed" : "Human Review"}
            </Badge>
            {result.tier > 0 && (
              <Badge variant={result.tier === 2 ? "tier2" : "tier1"}>
                Tier {result.tier}
              </Badge>
            )}
            {result.duplicate_prevented && (
              <Badge variant="default">Duplicate prevented</Badge>
            )}
          </div>
          <p className="text-sm text-gray-500 mt-1">{result.filename}</p>
        </div>
        <div className="text-right flex-shrink-0">
          <p className="text-2xl font-bold text-[#5B1F69]">
            {(result.calibrated_score * 100).toFixed(1)}%
          </p>
          <p className="text-xs text-gray-400">calibrated</p>
          <p className="text-xs text-gray-400">
            {result.latency_ms.toFixed(0)} ms
          </p>
        </div>
      </div>

      {/* Confidence bars */}
      {result.top2.length > 0 && (
        <div className="mt-4 space-y-2">
          {result.top2.map(([cls, score]) => (
            <div key={cls}>
              <div className="flex justify-between text-xs mb-0.5">
                <span className="text-gray-600">{cls}</span>
                <span className="font-medium text-[#5B1F69]">{(score * 100).toFixed(1)}%</span>
              </div>
              <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#5B1F69] to-[#800089]"
                  style={{ width: `${score * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tier-2 rationale */}
      {result.tier2_rationale && (
        <div className="mt-4 bg-orange-50 border border-orange-100 rounded-lg p-3">
          <p className="text-xs font-semibold text-orange-700 mb-1">LLM Escalation Rationale</p>
          <p className="text-xs text-gray-700">{result.tier2_rationale}</p>
          {result.tier2_alternatives && (
            <p className="text-xs text-gray-500 mt-1">
              Alternatives: {result.tier2_alternatives.join(", ")}
            </p>
          )}
        </div>
      )}

      <PipelineStepper result={result} />

      <div className="mt-4 flex items-center gap-3">
        {onReplay && (
          <button
            onClick={onReplay}
            className="text-xs font-medium text-[#5B1F69] hover:text-[#800089] border border-[#5B1F69] rounded-lg px-3 py-1.5 transition-colors"
          >
            ↺ Replay Same Doc (Test Idempotency)
          </button>
        )}
        <button
          onClick={() => setShowTrace(!showTrace)}
          className="text-xs text-gray-500 hover:text-gray-700"
        >
          {showTrace ? "Hide" : "Show"} PII-Redacted Trace
        </button>
      </div>

      {showTrace && (
        <div className="mt-3 bg-gray-900 rounded-lg p-3 text-xs font-mono text-green-400 overflow-auto max-h-32">
          {result.log_snippet}
        </div>
      )}
    </div>
  );
}

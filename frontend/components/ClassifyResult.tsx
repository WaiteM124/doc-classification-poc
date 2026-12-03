"use client";
import { useState } from "react";
import type { ClassifyResponse } from "@/lib/api";
import { Badge, Card } from "./ui";
import { PipelineStepper } from "./PipelineStepper";

function TraceIdPill({ traceId, enabled }: { traceId: string; enabled: boolean }) {
  const [copied, setCopied] = useState(false);
  const short = traceId.slice(0, 8) + "…";
  const copy = () => {
    navigator.clipboard.writeText(traceId).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="flex items-center gap-1.5 mt-2 flex-wrap">
      <span
        className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
          enabled
            ? "bg-violet-50 border-violet-200 text-violet-700"
            : "bg-gray-50 border-gray-200 text-gray-400"
        }`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${enabled ? "bg-violet-500" : "bg-gray-300"}`} />
        {enabled ? "Langfuse: Live" : "Langfuse: Local"}
      </span>
      <button
        onClick={copy}
        title="Copy trace ID"
        className="inline-flex items-center gap-1 text-[10px] font-mono text-gray-400 hover:text-gray-600 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-full px-2 py-0.5 transition-colors"
      >
        trace {short}
        <span className="ml-0.5">{copied ? "✓" : "⎘"}</span>
      </button>
    </div>
  );
}

export function ClassifyResult({
  result,
  onReplay,
}: {
  result: ClassifyResponse;
  onReplay?: () => void;
}) {
  const [showTrace, setShowTrace] = useState(false);
  const failed = result.extraction_path === "failed";

  return (
    <Card className="p-5">
      {/* Header row */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <h3 className="font-semibold text-[#1E1B2E] text-base">
              {failed ? "Extraction Failed" : result.predicted_class}
            </h3>
            {!failed && (
              <>
                {result.route_decision === "auto_route" ? (
                  <Badge variant="auto">Auto-routed</Badge>
                ) : (
                  <Badge variant="review">Human Review</Badge>
                )}
                <Badge variant={result.tier === 2 ? "tier2" : "tier1"}>Tier {result.tier}</Badge>
                {result.duplicate_prevented && <Badge variant="muted">Duplicate</Badge>}
              </>
            )}
            {failed && <Badge variant="failed">{result.fail_reason}</Badge>}
          </div>
          <p className="text-xs text-gray-400 truncate max-w-80">{result.filename}</p>
        </div>
        {!failed && (
          <div className="text-right flex-shrink-0">
            <p className="text-2xl font-bold text-[#5B1F69] leading-tight">
              {(result.calibrated_score * 100).toFixed(1)}%
            </p>
            <p className="text-[10px] text-gray-400">calibrated confidence</p>
            <p className="text-[10px] text-gray-400">{result.latency_ms.toFixed(0)} ms</p>
          </div>
        )}
      </div>

      {/* Trace ID + Langfuse badge */}
      <TraceIdPill traceId={result.trace_id ?? "local"} enabled={result.langfuse_enabled ?? false} />

      {/* Confidence bars */}
      {result.top2.length > 0 && (
        <div className="mt-3 space-y-2">
          {result.top2.map(([cls, score]) => (
            <div key={cls}>
              <div className="flex justify-between text-xs mb-0.5">
                <span className="text-gray-600">{cls}</span>
                <span className="font-semibold text-[#5B1F69]">{(score * 100).toFixed(1)}%</span>
              </div>
              <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#5B1F69] to-[#800089]"
                  style={{ width: `${Math.min(score * 100, 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Raw score comparison */}
      {!failed && result.raw_score > 0 && (
        <div className="mt-2 flex items-center gap-4 text-xs text-gray-400">
          <span>Raw: <span className="font-medium text-gray-600">{(result.raw_score * 100).toFixed(1)}%</span></span>
          <span>Calibrated: <span className="font-medium text-[#5B1F69]">{(result.calibrated_score * 100).toFixed(1)}%</span></span>
          <span className="text-gray-300">|</span>
          <span>Policy threshold: <span className="font-medium text-gray-600">{result.route_reason.match(/threshold (\d+\.\d+)/)?.[1] ?? "—"}</span></span>
        </div>
      )}

      {/* Tier-2 rationale */}
      {result.tier2_rationale && (
        <div className="mt-3 bg-orange-50 border border-orange-100 rounded-xl p-3">
          <p className="text-xs font-semibold text-orange-700 mb-0.5">LLM Escalation Rationale</p>
          <p className="text-xs text-gray-700 leading-relaxed">{result.tier2_rationale}</p>
          {result.tier2_alternatives && result.tier2_alternatives.length > 0 && (
            <p className="text-xs text-gray-500 mt-1">
              Alternatives considered: {result.tier2_alternatives.join(", ")}
            </p>
          )}
        </div>
      )}

      {/* Route decision */}
      {!failed && (
        <div className={`mt-3 rounded-xl p-3 text-xs ${
          result.route_decision === "auto_route"
            ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
            : "bg-red-50 border border-red-200 text-red-700"
        }`}>
          <span className="font-semibold">
            {result.route_decision === "auto_route" ? "✓ Auto-routed" : "⚑ Sent to Human Review"}
          </span>
          {" — "}
          {result.route_reason}
        </div>
      )}

      <PipelineStepper result={result} />

      {/* Actions */}
      <div className="mt-4 flex items-center gap-3 flex-wrap">
        {onReplay && (
          <button
            onClick={onReplay}
            className="text-xs font-medium text-[#5B1F69] hover:text-[#800089] border border-[#5B1F69] hover:bg-purple-50 rounded-lg px-3 py-1.5 transition-colors"
          >
            ↺ Replay (test idempotency)
          </button>
        )}
        <button
          onClick={() => setShowTrace(!showTrace)}
          className="text-xs text-gray-400 hover:text-gray-600 transition-colors"
        >
          {showTrace ? "▲" : "▼"} PII-redacted trace
        </button>
      </div>
      {showTrace && (
        <pre className="mt-2 bg-gray-900 rounded-xl p-3 text-xs font-mono text-green-400 overflow-auto max-h-28 leading-relaxed">
          {result.log_snippet}
        </pre>
      )}
    </Card>
  );
}

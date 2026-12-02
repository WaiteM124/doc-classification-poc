"use client";

import { useState } from "react";
import { runSyntheticBurst } from "@/lib/api";
import type { BatchResult } from "@/lib/api";
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from "recharts";
import { Card, KpiTile, Spinner } from "@/components/ui";

const SLA_MS = 30_000;

export function BurstSimulatorTab() {
  const [result, setResult] = useState<BatchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeN, setActiveN] = useState<number | null>(null);

  const run = async (n: number) => {
    setLoading(true);
    setActiveN(n);
    setError(null);
    try {
      setResult(await runSyntheticBurst(n));
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const slaMet = result ? result.p95_latency_ms <= SLA_MS : null;

  return (
    <div className="space-y-6">
      {/* Burst buttons */}
      <div>
        <h2 className="text-sm font-semibold text-[#1E1B2E] mb-3">One-click synthetic burst</h2>
        <div className="flex gap-3 flex-wrap">
          {[25, 50, 100].map((n) => (
            <button
              key={n}
              onClick={() => run(n)}
              disabled={loading}
              className={`flex items-center gap-2 px-6 py-3 rounded-xl font-semibold text-sm transition-opacity shadow-sm disabled:opacity-60 ${
                activeN === n && loading
                  ? "bg-gray-200 text-gray-500"
                  : "bg-gradient-to-r from-[#5B1F69] to-[#800089] text-white hover:opacity-90"
              }`}
            >
              {activeN === n && loading ? <Spinner /> : null}
              {n}-doc burst
            </button>
          ))}
        </div>
      </div>

      {error && (
        <Card className="p-4 border-red-200 bg-red-50">
          <p className="text-xs text-red-700">{error}</p>
        </Card>
      )}

      {result && (
        <>
          {/* SLA banner */}
          <Card className={`p-5 ${slaMet ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
            <div className="flex items-center gap-4">
              <span className="text-3xl">{slaMet ? "✅" : "❌"}</span>
              <div>
                <p className={`text-sm font-bold ${slaMet ? "text-emerald-800" : "text-red-800"}`}>
                  p95 latency {result.p95_latency_ms.toFixed(0)} ms —{" "}
                  {slaMet ? "within" : "exceeds"} 30,000 ms SLA target
                </p>
                <p className="text-xs text-gray-500 mt-0.5">
                  {result.auto_route_count} auto-routed · {result.human_review_count} to review ·{" "}
                  {result.tier2_count} Tier-2 escalations · {result.failed_count} failed
                </p>
              </div>
            </div>
          </Card>

          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KpiTile label="Total processed" value={result.total.toString()} color="plum" />
            <KpiTile
              label="p95 latency"
              value={result.p95_latency_ms.toFixed(0) + " ms"}
              sub={slaMet ? "✓ Within SLA" : "⚠ Exceeds SLA"}
              color={slaMet ? "emerald" : "coral"}
            />
            <KpiTile
              label="Tier-2 escalation"
              value={result.total > 0 ? ((result.tier2_count / result.total) * 100).toFixed(1) + "%" : "—"}
              color="slate"
            />
            <KpiTile label="Review queue depth" value={result.queue_depth.toString()} color="coral" />
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card className="p-5">
              <p className="text-sm font-semibold text-[#1E1B2E] mb-3">Extraction path split</p>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={[
                  { name: "Native PDF", value: result.native_pdf_count },
                  { name: "OCR", value: result.ocr_count },
                  { name: "DOCX", value: result.docx_count },
                  { name: "Failed", value: result.failed_count },
                ]} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="value" fill="#5B1F69" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Card>
            <Card className="p-5">
              <p className="text-sm font-semibold text-[#1E1B2E] mb-3">Route & tier split</p>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={[
                  { name: "Auto-route", value: result.auto_route_count },
                  { name: "Human Review", value: result.human_review_count },
                  { name: "Tier 1", value: result.tier1_count },
                  { name: "Tier 2", value: result.tier2_count },
                ]} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="value" fill="#800089" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Card>
          </div>
        </>
      )}

      {!result && !loading && (
        <Card className="p-10 text-center">
          <p className="text-sm text-gray-400">Click a burst size above to simulate.</p>
          <p className="text-xs text-gray-300 mt-1">Generates synthetic documents and runs them through the full pipeline.</p>
        </Card>
      )}
    </div>
  );
}

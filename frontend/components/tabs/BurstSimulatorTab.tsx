"use client";

import { useState } from "react";
import { runSyntheticBurst } from "@/lib/api";
import type { BatchResult } from "@/lib/api";
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from "recharts";

const SLA_TARGET_MS = 30_000;

export function BurstSimulatorTab() {
  const [result, setResult] = useState<BatchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runBurst = async (n: number) => {
    setLoading(true);
    setError(null);
    try {
      const r = await runSyntheticBurst(n);
      setResult(r);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const slaPct = result
    ? result.p95_latency_ms <= SLA_TARGET_MS
      ? "✓ SLA Met"
      : "✗ SLA Missed"
    : null;

  const slaGreen = result ? result.p95_latency_ms <= SLA_TARGET_MS : false;

  const breakdownData = result
    ? [
        { name: "Native PDF", value: result.native_pdf_count },
        { name: "OCR", value: result.ocr_count },
        { name: "DOCX", value: result.docx_count },
        { name: "Failed", value: result.failed_count },
      ]
    : [];

  const routeData = result
    ? [
        { name: "Auto-Route", value: result.auto_route_count },
        { name: "Human Review", value: result.human_review_count },
        { name: "Tier 1", value: result.tier1_count },
        { name: "Tier 2", value: result.tier2_count },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Burst buttons */}
      <div>
        <p className="text-sm font-semibold text-[#1E1B2E] mb-3">One-Click Burst Test</p>
        <div className="flex gap-3">
          {[25, 50, 100].map((n) => (
            <button
              key={n}
              onClick={() => runBurst(n)}
              disabled={loading}
              className="px-6 py-3 font-semibold rounded-xl bg-gradient-to-r from-[#5B1F69] to-[#800089] text-white hover:opacity-90 transition-opacity disabled:opacity-50 shadow-sm"
            >
              {loading ? "Running…" : `${n}-doc burst`}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">{error}</div>
      )}

      {result && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
              <p className="text-xs text-gray-500">Total Processed</p>
              <p className="text-2xl font-bold text-[#5B1F69]">{result.total}</p>
            </div>
            <div className={`bg-white rounded-xl border p-4 shadow-sm ${slaGreen ? "border-emerald-200" : "border-red-200"}`}>
              <p className="text-xs text-gray-500">p95 Latency</p>
              <p className={`text-2xl font-bold ${slaGreen ? "text-emerald-600" : "text-[#FF4D4F]"}`}>
                {result.p95_latency_ms.toFixed(0)} ms
              </p>
              <p className={`text-xs mt-0.5 font-medium ${slaGreen ? "text-emerald-600" : "text-[#FF4D4F]"}`}>
                {slaPct} (&lt;30 s target)
              </p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
              <p className="text-xs text-gray-500">Tier-2 Escalation %</p>
              <p className="text-2xl font-bold text-orange-600">
                {result.total > 0
                  ? ((result.tier2_count / result.total) * 100).toFixed(1)
                  : "0.0"}%
              </p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
              <p className="text-xs text-gray-500">Queue Depth</p>
              <p className="text-2xl font-bold text-[#FF4D4F]">{result.queue_depth}</p>
            </div>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
              <p className="text-sm font-semibold text-[#1E1B2E] mb-4">Extraction Path Split</p>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={breakdownData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="value" fill="#5B1F69" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
              <p className="text-sm font-semibold text-[#1E1B2E] mb-4">Route & Tier Split</p>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={routeData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="value" fill="#800089" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* SLA indicator */}
          <div className={`rounded-xl p-5 border ${slaGreen ? "bg-emerald-50 border-emerald-200" : "bg-red-50 border-red-200"}`}>
            <div className="flex items-center gap-3">
              <span className="text-2xl">{slaGreen ? "✅" : "❌"}</span>
              <div>
                <p className={`font-semibold ${slaGreen ? "text-emerald-800" : "text-red-800"}`}>
                  p95 latency {result.p95_latency_ms.toFixed(0)} ms —{" "}
                  {slaGreen ? "within" : "exceeds"} 30,000 ms SLA target
                </p>
                <p className="text-xs text-gray-500 mt-0.5">
                  {result.auto_route_count} auto-routed · {result.human_review_count} to review ·{" "}
                  {result.tier2_count} Tier-2 escalations
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

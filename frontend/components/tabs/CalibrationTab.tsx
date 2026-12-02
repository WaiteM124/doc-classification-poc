"use client";

import { useState, useEffect } from "react";
import { getEvals, simulateThresholds } from "@/lib/api";
import type { EvalMetrics, ThresholdSimResponse } from "@/lib/api";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine,
  BarChart, Bar, Cell, ResponsiveContainer, CartesianGrid, Legend,
} from "recharts";

const CATEGORIES = [
  "Contract", "Invoice", "Employee Grievance", "Policy Query",
  "Compliance Report", "Health & Safety Incident", "Disciplinary / HR Case",
  "Employment Tribunal Notice", "Client Onboarding / KYC",
  "Insurance Certificate", "Supplier Agreement", "General Correspondence",
];

const DEFAULT_THRESHOLDS: Record<string, number> = {
  "Employee Grievance": 0.95, "Compliance Report": 0.95,
  "Employment Tribunal Notice": 0.95, "Disciplinary / HR Case": 0.95,
  "Invoice": 0.85, "Policy Query": 0.85, "General Correspondence": 0.85,
  "Contract": 0.90, "Health & Safety Incident": 0.90,
  "Client Onboarding / KYC": 0.90, "Insurance Certificate": 0.90,
  "Supplier Agreement": 0.90,
};

const PRESETS: Record<string, Record<string, number>> = {
  Conservative: Object.fromEntries(CATEGORIES.map((c) => [c, Math.min((DEFAULT_THRESHOLDS[c] ?? 0.9) + 0.03, 0.99)])),
  Balanced: DEFAULT_THRESHOLDS,
  Aggressive: Object.fromEntries(CATEGORIES.map((c) => [c, Math.max((DEFAULT_THRESHOLDS[c] ?? 0.9) - 0.05, 0.5)])),
};

export function CalibrationTab() {
  const [metrics, setMetrics] = useState<EvalMetrics | null>(null);
  const [sim, setSim] = useState<ThresholdSimResponse | null>(null);
  const [thresholds, setThresholds] = useState({ ...DEFAULT_THRESHOLDS });
  const [loading, setLoading] = useState(true);
  const [simLoading, setSimLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getEvals()
      .then(setMetrics)
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    setSimLoading(true);
    simulateThresholds(thresholds)
      .then(setSim)
      .catch(() => {})
      .finally(() => setSimLoading(false));
  }, [thresholds]);

  if (loading) return <div className="text-center py-16 text-gray-400">Loading holdout metrics…</div>;
  if (error) return <div className="text-red-600 p-4">{error} — run the corpus generator first.</div>;
  if (!metrics) return null;

  const reliabilityData = metrics.reliability_bins.map((b) => ({
    conf: ((b.bin_lower + b.bin_upper) / 2).toFixed(2),
    uncal: b.confidence,
    cal: b.accuracy,
    perfect: (b.bin_lower + b.bin_upper) / 2,
  }));

  const f1Data = CATEGORIES.map((c) => ({
    name: c.length > 18 ? c.slice(0, 18) + "…" : c,
    f1: metrics.per_class_f1[c] ?? 0,
    coverage: sim?.per_class_coverage?.[c] ?? 0,
  }));

  return (
    <div className="space-y-8">
      {/* KPI row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Macro F1", value: (metrics.macro_f1 * 100).toFixed(1) + "%" },
          { label: "ECE Raw", value: metrics.ece_raw.toFixed(4) },
          { label: "ECE Calibrated", value: metrics.ece_calibrated.toFixed(4) },
          { label: "Holdout Docs", value: metrics.n_holdout.toString() },
        ].map(({ label, value }) => (
          <div key={label} className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
            <p className="text-xs text-gray-500 mb-1">{label}</p>
            <p className="text-2xl font-bold text-[#5B1F69]">{value}</p>
          </div>
        ))}
      </div>

      {/* Preset buttons */}
      <div>
        <p className="text-sm font-semibold text-[#1E1B2E] mb-3">Risk Profile Presets</p>
        <div className="flex gap-3">
          {(["Conservative", "Balanced", "Aggressive"] as const).map((p) => (
            <button
              key={p}
              onClick={() => setThresholds({ ...PRESETS[p] })}
              className="px-4 py-2 text-sm font-medium rounded-lg border border-[#5B1F69] text-[#5B1F69] hover:bg-[#5B1F69] hover:text-white transition-colors"
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* Live simulation KPIs */}
      {sim && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
            <p className="text-xs text-gray-500">Auto-Route Coverage</p>
            <p className="text-2xl font-bold text-[#5B1F69]">{(sim.auto_route_coverage * 100).toFixed(1)}%</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
            <p className="text-xs text-gray-500">Auto-Routed Accuracy</p>
            <p className="text-2xl font-bold text-emerald-600">{(sim.auto_route_accuracy * 100).toFixed(1)}%</p>
          </div>
          <div className="bg-white rounded-xl border border-red-200 p-4 shadow-sm">
            <p className="text-xs text-gray-500">Missed High-Risk</p>
            <p className="text-2xl font-bold text-[#FF4D4F]">{sim.missed_high_risk}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
            <p className="text-xs text-gray-500">Daily Review Volume (2k/day)</p>
            <p className="text-2xl font-bold text-orange-600">{sim.daily_human_review_volume}</p>
          </div>
        </div>
      )}

      {/* Threshold sliders */}
      <div className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm">
        <p className="text-sm font-semibold text-[#1E1B2E] mb-4">Per-Class Thresholds</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {CATEGORIES.map((cat) => (
            <div key={cat}>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-gray-600">{cat}</span>
                <span className="font-medium text-[#5B1F69]">{(thresholds[cat] ?? 0.9).toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={0.99}
                step={0.01}
                value={thresholds[cat] ?? 0.9}
                onChange={(e) =>
                  setThresholds((prev) => ({ ...prev, [cat]: parseFloat(e.target.value) }))
                }
                className="w-full h-1.5 accent-[#5B1F69]"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Reliability diagram */}
      <div className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <p className="text-sm font-semibold text-[#1E1B2E]">Reliability Diagram</p>
          <div className="flex gap-4 text-xs">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-[#5B1F69] inline-block" /> Calibrated accuracy
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-orange-400 inline-block" /> Raw confidence
            </span>
            <span className="flex items-center gap-1.5 text-gray-400">
              <span className="w-3 h-0.5 bg-gray-300 border-dashed inline-block" /> Perfect calibration
            </span>
          </div>
        </div>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={reliabilityData} margin={{ top: 5, right: 20, bottom: 5, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis dataKey="conf" label={{ value: "Confidence", position: "insideBottom", offset: -2 }} tick={{ fontSize: 10 }} />
            <YAxis domain={[0, 1]} tick={{ fontSize: 10 }} />
            <Tooltip formatter={(v) => typeof v === "number" ? (v * 100).toFixed(1) + "%" : v} />
            <ReferenceLine stroke="#d1d5db" strokeDasharray="4 4" segment={[{ x: "0.00", y: 0 }, { x: "1.00", y: 1 }]} />
            <Line type="monotone" dataKey="cal" stroke="#5B1F69" strokeWidth={2} dot={false} name="Calibrated accuracy" />
            <Line type="monotone" dataKey="uncal" stroke="#f97316" strokeWidth={2} dot={false} name="Raw confidence" />
          </LineChart>
        </ResponsiveContainer>
        <div className="mt-2 flex gap-6 text-xs text-gray-500">
          <span>ECE raw: <strong className="text-[#1E1B2E]">{metrics.ece_raw.toFixed(4)}</strong></span>
          <span>ECE calibrated: <strong className="text-[#5B1F69]">{metrics.ece_calibrated.toFixed(4)}</strong></span>
          <span>Delta: <strong className="text-emerald-600">-{(metrics.ece_raw - metrics.ece_calibrated).toFixed(4)}</strong></span>
        </div>
      </div>

      {/* Per-class F1 & Coverage */}
      <div className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm">
        <p className="text-sm font-semibold text-[#1E1B2E] mb-4">Per-Class F1 & Coverage</p>
        <ResponsiveContainer width="100%" height={320}>
          <BarChart data={f1Data} layout="vertical" margin={{ left: 120, right: 20 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" horizontal={false} />
            <XAxis type="number" domain={[0, 1]} tick={{ fontSize: 10 }} tickFormatter={(v) => `${(v * 100).toFixed(0)}%`} />
            <YAxis type="category" dataKey="name" tick={{ fontSize: 10 }} width={110} />
            <Tooltip formatter={(v) => typeof v === "number" ? (v * 100).toFixed(1) + "%" : v} />
            <Legend />
            <Bar dataKey="f1" name="F1" fill="#5B1F69" radius={[0, 3, 3, 0]} />
            {sim && <Bar dataKey="coverage" name="Auto-Route Coverage" fill="#800089" opacity={0.6} radius={[0, 3, 3, 0]} />}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

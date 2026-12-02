"use client";

import { useState, useEffect } from "react";
import { getEvals, simulateThresholds } from "@/lib/api";
import type { EvalMetrics, ThresholdSimResponse } from "@/lib/api";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine,
  BarChart, Bar, ResponsiveContainer, CartesianGrid, Legend,
} from "recharts";
import { Card, KpiTile } from "@/components/ui";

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
  "Client Onboarding / KYC": 0.90, "Insurance Certificate": 0.90, "Supplier Agreement": 0.90,
};

const PRESETS = {
  Conservative: Object.fromEntries(CATEGORIES.map((c) => [c, Math.min((DEFAULT_THRESHOLDS[c] ?? 0.9) + 0.03, 0.99)])),
  Balanced: DEFAULT_THRESHOLDS,
  Aggressive: Object.fromEntries(CATEGORIES.map((c) => [c, Math.max((DEFAULT_THRESHOLDS[c] ?? 0.9) - 0.05, 0.5)])),
};

export function CalibrationTab({ externalMetrics }: { externalMetrics: EvalMetrics | null }) {
  const [metrics, setMetrics] = useState<EvalMetrics | null>(externalMetrics);
  const [sim, setSim] = useState<ThresholdSimResponse | null>(null);
  const [thresholds, setThresholds] = useState({ ...DEFAULT_THRESHOLDS });
  const [loading, setLoading] = useState(!externalMetrics);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (externalMetrics) { setMetrics(externalMetrics); setLoading(false); return; }
    getEvals().then(setMetrics).catch((e) => setError(String(e))).finally(() => setLoading(false));
  }, [externalMetrics]);

  useEffect(() => {
    simulateThresholds(thresholds).then(setSim).catch(() => {});
  }, [thresholds]);

  if (loading) return <div className="text-center py-16 text-gray-400">Loading holdout metrics…</div>;
  if (error) return <div className="text-sm text-red-600 p-4 bg-red-50 rounded-2xl">{error} — run <code>python scripts/generate_corpus.py</code> first.</div>;
  if (!metrics) return null;

  const reliabilityData = metrics.reliability_bins
    .filter((b) => b.count > 0)
    .map((b) => ({
      conf: ((b.bin_lower + b.bin_upper) / 2).toFixed(2),
      "Raw confidence": +b.confidence.toFixed(3),
      "Calibrated accuracy": +b.accuracy.toFixed(3),
      count: b.count,
    }));

  const f1Data = CATEGORIES.map((c) => ({
    name: c.length > 16 ? c.slice(0, 15) + "…" : c,
    "F1 Score": +(metrics.per_class_f1[c] ?? 0).toFixed(3),
    "Coverage": +(sim?.per_class_coverage?.[c] ?? 0).toFixed(3),
  }));

  return (
    <div className="space-y-6">
      {/* KPI row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiTile label="Macro F1" value={(metrics.macro_f1 * 100).toFixed(2) + "%"} color="plum" />
        <KpiTile
          label="Calibration Gain"
          value={`${(metrics.ece_raw / metrics.ece_calibrated).toFixed(1)}×`}
          sub={`ECE ${metrics.ece_raw.toFixed(3)} → ${metrics.ece_calibrated.toFixed(3)}`}
          color="plum"
        />
        <KpiTile
          label="Auto-route Accuracy"
          value={(metrics.auto_route_accuracy * 100).toFixed(0) + "%"}
          color="emerald"
        />
        <KpiTile label="Holdout Docs" value={metrics.n_holdout.toString()} color="slate" sub="locked test split" />
      </div>

      {/* Sim KPIs */}
      {sim && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <KpiTile label="Auto-route Coverage" value={(sim.auto_route_coverage * 100).toFixed(1) + "%"} color="plum" />
          <KpiTile label="Auto-routed Accuracy" value={(sim.auto_route_accuracy * 100).toFixed(1) + "%"} color="emerald" />
          <KpiTile label="Missed High-Risk" value={sim.missed_high_risk.toString()} color="coral" sub="docs mis-routed auto" />
          <KpiTile label="Daily Review Volume" value={sim.daily_human_review_volume.toLocaleString()} sub="at 2,000 docs/day" color="slate" />
        </div>
      )}

      {/* Preset buttons + sliders */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <p className="text-sm font-semibold text-[#1E1B2E] mr-2">Risk Presets</p>
          {(["Conservative", "Balanced", "Aggressive"] as const).map((p) => (
            <button
              key={p}
              onClick={() => setThresholds({ ...PRESETS[p] })}
              className="px-3 py-1 text-xs font-medium rounded-lg border border-[#5B1F69] text-[#5B1F69] hover:bg-[#5B1F69] hover:text-white transition-colors"
            >
              {p}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
          {CATEGORIES.map((cat) => (
            <div key={cat}>
              <div className="flex justify-between text-xs mb-0.5">
                <span className="text-gray-600">{cat}</span>
                <span className="font-semibold text-[#5B1F69]">{(thresholds[cat] ?? 0.9).toFixed(2)}</span>
              </div>
              <input
                type="range" min={0.5} max={0.99} step={0.01}
                value={thresholds[cat] ?? 0.9}
                onChange={(e) => setThresholds((prev) => ({ ...prev, [cat]: parseFloat(e.target.value) }))}
                className="w-full h-1.5 accent-[#5B1F69] cursor-pointer"
              />
            </div>
          ))}
        </div>
      </Card>

      {/* Charts row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Reliability diagram */}
        <Card className="p-5">
          <div className="mb-3">
            <p className="text-sm font-semibold text-[#1E1B2E]">Reliability Diagram</p>
            <p className="text-xs text-gray-400 mt-0.5">
              ECE: raw <strong>{metrics.ece_raw.toFixed(4)}</strong> → calibrated{" "}
              <strong className="text-[#5B1F69]">{metrics.ece_calibrated.toFixed(4)}</strong>
            </p>
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={reliabilityData} margin={{ top: 4, right: 8, bottom: 20, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="conf" tick={{ fontSize: 10 }} label={{ value: "Confidence", position: "insideBottom", offset: -12, fontSize: 10 }} />
              <YAxis domain={[0, 1]} tick={{ fontSize: 10 }} tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} />
              <Tooltip formatter={(v) => typeof v === "number" ? `${(v * 100).toFixed(1)}%` : String(v)} />
              <Legend wrapperStyle={{ fontSize: 10, paddingTop: 8 }} />
              <ReferenceLine stroke="#e2e8f0" strokeDasharray="4 4" segment={[{ x: "0.00", y: 0 }, { x: "1.00", y: 1 }]} />
              <Line type="monotone" dataKey="Calibrated accuracy" stroke="#5B1F69" strokeWidth={2} dot={{ r: 3 }} />
              <Line type="monotone" dataKey="Raw confidence" stroke="#f97316" strokeWidth={2} dot={{ r: 3 }} strokeDasharray="4 2" />
            </LineChart>
          </ResponsiveContainer>
        </Card>

        {/* Per-class F1 */}
        <Card className="p-5">
          <p className="text-sm font-semibold text-[#1E1B2E] mb-3">Per-Class F1 & Auto-route Coverage</p>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={f1Data} layout="vertical" margin={{ left: 10, right: 20, top: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
              <XAxis type="number" domain={[0, 1]} tick={{ fontSize: 9 }} tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 9 }} width={105} />
              <Tooltip formatter={(v) => typeof v === "number" ? `${(v * 100).toFixed(1)}%` : String(v)} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              <Bar dataKey="F1 Score" fill="#5B1F69" radius={[0, 3, 3, 0]} barSize={8} />
              {sim && <Bar dataKey="Coverage" fill="#800089" opacity={0.5} radius={[0, 3, 3, 0]} barSize={8} />}
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      {/* Confusion highlights */}
      {metrics.confusion_highlights.length > 0 && (
        <Card className="p-5">
          <p className="text-sm font-semibold text-[#1E1B2E] mb-3">Confusion Highlights (holdout)</p>
          <div className="space-y-2">
            {metrics.confusion_highlights.slice(0, 6).map((h, i) => (
              <div key={i} className="flex items-center gap-3 text-xs">
                <span className="text-gray-600 font-medium w-56 truncate">{h.true}</span>
                <span className="text-gray-400">→</span>
                <span className="text-[#FF4D4F] font-medium w-56 truncate">{h.predicted}</span>
                <span className="ml-auto font-bold text-gray-700 bg-gray-100 px-2 py-0.5 rounded-full">{h.count}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

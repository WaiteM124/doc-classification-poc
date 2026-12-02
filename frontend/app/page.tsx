"use client";

import { useState, useEffect } from "react";
import { TriageTab } from "@/components/tabs/TriageTab";
import { CalibrationTab } from "@/components/tabs/CalibrationTab";
import { ReviewQueueTab } from "@/components/tabs/ReviewQueueTab";
import { BurstSimulatorTab } from "@/components/tabs/BurstSimulatorTab";
import { getEvals } from "@/lib/api";
import type { EvalMetrics } from "@/lib/api";

const TABS = [
  { id: "triage", label: "Live Triage" },
  { id: "calibration", label: "Calibration Lab" },
  { id: "review", label: "Review Queue" },
  { id: "burst", label: "Burst Simulator" },
];

export default function Home() {
  const [activeTab, setActiveTab] = useState("triage");
  const [metrics, setMetrics] = useState<EvalMetrics | null>(null);

  useEffect(() => {
    getEvals().then(setMetrics).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-[#F8F7F5]">
      {/* Top header */}
      <header className="bg-white border-b border-slate-200 shadow-sm sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-6">
          {/* Brand row */}
          <div className="flex items-center gap-3 py-3 border-b border-slate-100">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#5B1F69] to-[#800089] flex items-center justify-center flex-shrink-0">
              <span className="text-white text-[10px] font-bold tracking-wide">DC</span>
            </div>
            <div>
              <h1 className="text-sm font-bold text-[#1E1B2E]">Document Classification POC</h1>
              <p className="text-[10px] text-gray-400">
                Tiered calibrated pipeline · 12 categories · 100% synthetic corpus
              </p>
            </div>

            {/* Live KPI strip */}
            {metrics && (
              <div className="ml-auto hidden md:flex items-center gap-6">
                <Kpi label="Macro F1" value={(metrics.macro_f1 * 100).toFixed(1) + "%"} color="#5B1F69" />
                <Kpi
                  label="Calibration Gain"
                  value={`${(metrics.ece_raw / metrics.ece_calibrated).toFixed(1)}×`}
                  sub={`ECE ${metrics.ece_raw.toFixed(3)} → ${metrics.ece_calibrated.toFixed(3)}`}
                  color="#800089"
                />
                <Kpi
                  label="Auto-route Accuracy"
                  value={(metrics.auto_route_accuracy * 100).toFixed(0) + "%"}
                  color="#059669"
                />
                <Kpi label="SLA Target" value="<30 s" sub="p95 latency" color="#6B7280" />
              </div>
            )}
          </div>

          {/* Tab nav */}
          <nav className="flex">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? "border-[#5B1F69] text-[#5B1F69]"
                    : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Mobile KPI strip */}
      {metrics && (
        <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex gap-4 overflow-x-auto">
          <Kpi label="F1" value={(metrics.macro_f1 * 100).toFixed(1) + "%"} color="#5B1F69" />
          <Kpi label="ECE gain" value={(metrics.ece_raw / metrics.ece_calibrated).toFixed(1) + "×"} color="#800089" />
          <Kpi label="Accuracy" value={(metrics.auto_route_accuracy * 100).toFixed(0) + "%"} color="#059669" />
        </div>
      )}

      {/* Main content */}
      <main className="max-w-7xl mx-auto px-4 py-6 md:px-6 md:py-8">
        {activeTab === "triage" && <TriageTab />}
        {activeTab === "calibration" && <CalibrationTab externalMetrics={metrics} />}
        {activeTab === "review" && <ReviewQueueTab />}
        {activeTab === "burst" && <BurstSimulatorTab />}
      </main>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  color,
}: {
  label: string;
  value: string;
  sub?: string;
  color: string;
}) {
  return (
    <div className="flex-shrink-0">
      <p className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">{label}</p>
      <p className="text-sm font-bold" style={{ color }}>
        {value}
      </p>
      {sub && <p className="text-[9px] text-gray-400">{sub}</p>}
    </div>
  );
}

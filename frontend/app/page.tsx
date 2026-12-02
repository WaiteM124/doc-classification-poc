"use client";

import { useState } from "react";
import { TriageTab } from "@/components/tabs/TriageTab";
import { CalibrationTab } from "@/components/tabs/CalibrationTab";
import { ReviewQueueTab } from "@/components/tabs/ReviewQueueTab";
import { BurstSimulatorTab } from "@/components/tabs/BurstSimulatorTab";

const TABS = [
  { id: "triage", label: "Live Triage & Pipeline Trace" },
  { id: "calibration", label: "Precision–Coverage & Calibration" },
  { id: "review", label: "Human Review Queue" },
  { id: "burst", label: "Burst Simulator & SLA" },
];

export default function Home() {
  const [activeTab, setActiveTab] = useState("triage");

  return (
    <div className="min-h-screen bg-[#F8F7F5]">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 shadow-sm">
        <div className="max-w-7xl mx-auto px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#5B1F69] to-[#800089] flex items-center justify-center">
              <span className="text-white text-xs font-bold">DC</span>
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#1E1B2E]">Document Classification POC</h1>
              <p className="text-xs text-gray-500">Tiered calibrated pipeline · 12 categories · Synthetic corpus</p>
            </div>
          </div>
        </div>

        {/* Tab nav */}
        <div className="max-w-7xl mx-auto px-6">
          <nav className="flex gap-1 overflow-x-auto">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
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

      {/* Content */}
      <main className="max-w-7xl mx-auto px-6 py-8">
        {activeTab === "triage" && <TriageTab />}
        {activeTab === "calibration" && <CalibrationTab />}
        {activeTab === "review" && <ReviewQueueTab />}
        {activeTab === "burst" && <BurstSimulatorTab />}
      </main>
    </div>
  );
}

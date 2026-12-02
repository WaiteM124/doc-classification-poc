"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { classifyFile } from "@/lib/api";
import type { ClassifyResponse } from "@/lib/api";
import { ClassifyResult } from "@/components/ClassifyResult";
import { Card, Spinner } from "@/components/ui";

const SAMPLE_CHIPS = [
  { label: "Native PDF Invoice", filename: "sample_invoice.pdf", badge: "PDF", color: "text-blue-700 bg-blue-50 border-blue-200" },
  { label: "Word Contract", filename: "sample_contract.docx", badge: "DOCX", color: "text-indigo-700 bg-indigo-50 border-indigo-200" },
  { label: "Scanned Compliance", filename: "sample_scanned_compliance.pdf", badge: "OCR", color: "text-orange-700 bg-orange-50 border-orange-200" },
  { label: "Borderline HR/Grievance", filename: "borderline_hr_grievance.txt", badge: "BORDERLINE", color: "text-red-700 bg-red-50 border-red-200" },
  { label: "Corrupt PDF", filename: "corrupt_file.pdf", badge: "FAIL", color: "text-gray-500 bg-gray-50 border-gray-200" },
];

export function TriageTab() {
  const [results, setResults] = useState<ClassifyResponse[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [autoLoaded, setAutoLoaded] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastFileRef = useRef<File | null>(null);

  // Auto-run the borderline sample on first load
  useEffect(() => {
    if (autoLoaded) return;
    setAutoLoaded(true);
    runSampleChip("borderline_hr_grievance.txt");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const runFiles = useCallback(async (files: File[]) => {
    setLoading(true);
    setError(null);
    lastFileRef.current = files[files.length - 1] ?? null;
    try {
      const newResults = await Promise.all(files.slice(0, 50).map((f) => classifyFile(f)));
      setResults((prev) => [...newResults, ...prev]);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  async function runSampleChip(filename: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/fixtures/${filename}`);
      if (!res.ok) throw new Error(`Fixture not available: ${filename}`);
      const blob = await res.blob();
      const file = new File([blob], filename, { type: blob.type });
      lastFileRef.current = file;
      const result = await classifyFile(file);
      setResults((prev) => [result, ...prev]);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  const handleReplay = useCallback(async () => {
    if (!lastFileRef.current) return;
    setLoading(true);
    setError(null);
    try {
      const result = await classifyFile(lastFileRef.current);
      setResults((prev) => [result, ...prev]);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      {/* Left column — upload + samples */}
      <div className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[#1E1B2E] mb-3">Upload Documents</h2>

          {/* Drop zone */}
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); runFiles(Array.from(e.dataTransfer.files)); }}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-colors ${
              dragging
                ? "border-[#800089] bg-purple-50"
                : "border-gray-200 hover:border-[#5B1F69] hover:bg-gray-50"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.png,.jpg,.jpeg,.txt"
              className="hidden"
              onChange={(e) => e.target.files && runFiles(Array.from(e.target.files))}
            />
            <div className="text-3xl mb-2">📄</div>
            <p className="text-sm font-medium text-[#1E1B2E]">Drop files or click to upload</p>
            <p className="text-xs text-gray-400 mt-1">PDF · DOCX · PNG/JPG · up to 50 files</p>
          </div>
        </div>

        {/* Sample chips */}
        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
            Quick samples
          </p>
          <div className="flex flex-col gap-2">
            {SAMPLE_CHIPS.map((chip) => (
              <button
                key={chip.filename}
                onClick={() => runSampleChip(chip.filename)}
                disabled={loading}
                className="flex items-center gap-3 px-4 py-2.5 bg-white border border-slate-200 rounded-xl hover:border-[#5B1F69] hover:shadow-sm transition-all text-left disabled:opacity-50 group"
              >
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${chip.color}`}>
                  {chip.badge}
                </span>
                <span className="text-sm text-gray-700 group-hover:text-[#5B1F69] font-medium transition-colors">
                  {chip.label}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Loading / error */}
        {loading && (
          <div className="flex items-center gap-2 text-sm text-[#5B1F69]">
            <Spinner />
            <span>Running pipeline…</span>
          </div>
        )}
        {error && (
          <Card className="p-3 border-red-200 bg-red-50">
            <p className="text-xs text-red-700">{error}</p>
          </Card>
        )}

        {/* How it works */}
        <Card className="p-4">
          <p className="text-xs font-semibold text-[#1E1B2E] mb-2">How the pipeline works</p>
          <ol className="text-xs text-gray-600 space-y-1.5">
            <li><span className="text-[#5B1F69] font-semibold">1.</span> Extract text (native PDF / DOCX / OCR for images)</li>
            <li><span className="text-[#5B1F69] font-semibold">2.</span> Tier-1 TF-IDF + LR with Platt calibration</li>
            <li><span className="text-[#5B1F69] font-semibold">3.</span> If below class threshold → Tier-2 LLM escalation</li>
            <li><span className="text-[#5B1F69] font-semibold">4.</span> Per-class policy gate (fail-closed)</li>
            <li><span className="text-[#5B1F69] font-semibold">5.</span> Idempotent case API or Human Review queue</li>
          </ol>
        </Card>
      </div>

      {/* Right column — results */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#1E1B2E]">Pipeline Trace</h2>
          {results.length > 0 && (
            <button
              onClick={() => setResults([])}
              className="text-xs text-gray-400 hover:text-gray-600"
            >
              Clear
            </button>
          )}
        </div>

        {results.length === 0 && !loading && (
          <Card className="p-10 text-center">
            <p className="text-sm text-gray-400">
              Loading sample classification…
            </p>
          </Card>
        )}

        {results.map((result, i) => (
          <ClassifyResult
            key={`${result.idempotency_key}-${i}`}
            result={result}
            onReplay={i === 0 ? handleReplay : undefined}
          />
        ))}
      </div>
    </div>
  );
}

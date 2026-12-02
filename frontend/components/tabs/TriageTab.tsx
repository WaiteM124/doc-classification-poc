"use client";

import { useState, useCallback, useRef } from "react";
import { classifyFile } from "@/lib/api";
import type { ClassifyResponse } from "@/lib/api";
import { ClassifyResult } from "@/components/ClassifyResult";

const SAMPLE_CHIPS = [
  { label: "Native PDF Invoice", filename: "sample_invoice.pdf" },
  { label: "Word Contract", filename: "sample_contract.docx" },
  { label: "Scanned Compliance", filename: "sample_scanned_compliance.pdf" },
  { label: "Borderline HR/Grievance", filename: "borderline_hr_grievance.txt" },
  { label: "Corrupt PDF", filename: "corrupt_file.pdf" },
];

export function TriageTab() {
  const [results, setResults] = useState<ClassifyResponse[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastFileRef = useRef<File | null>(null);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    setLoading(true);
    setError(null);
    const arr = Array.from(files).slice(0, 50);
    lastFileRef.current = arr[arr.length - 1] ?? null;
    try {
      const newResults = await Promise.all(arr.map((f) => classifyFile(f)));
      setResults((prev) => [...newResults, ...prev]);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      handleFiles(e.dataTransfer.files);
    },
    [handleFiles]
  );

  const handleSampleChip = async (filename: string) => {
    // Fetch the fixture from the backend fixtures endpoint
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/fixtures/${filename}`);
      if (!res.ok) throw new Error(`Fixture not found: ${filename}`);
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
  };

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
    <div className="space-y-6">
      {/* Upload area */}
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${
          dragging
            ? "border-[#800089] bg-purple-50"
            : "border-gray-300 hover:border-[#5B1F69] hover:bg-gray-50"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.png,.jpg,.jpeg,.txt"
          className="hidden"
          onChange={(e) => e.target.files && handleFiles(e.target.files)}
        />
        <div className="text-4xl mb-3">📄</div>
        <p className="text-base font-medium text-[#1E1B2E]">
          Drop files here or click to upload
        </p>
        <p className="text-sm text-gray-500 mt-1">
          PDF · DOCX · PNG/JPG — up to 50 files
        </p>
      </div>

      {/* Sample chips */}
      <div>
        <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">
          Quick samples
        </p>
        <div className="flex flex-wrap gap-2">
          {SAMPLE_CHIPS.map((chip) => (
            <button
              key={chip.filename}
              onClick={() => handleSampleChip(chip.filename)}
              disabled={loading}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#5B1F69] text-[#5B1F69] hover:bg-[#5B1F69] hover:text-white transition-colors disabled:opacity-50"
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex items-center gap-3 text-[#5B1F69]">
          <div className="w-4 h-4 border-2 border-[#5B1F69] border-t-transparent rounded-full animate-spin" />
          <span className="text-sm">Classifying…</span>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Results */}
      {results.map((result, i) => (
        <ClassifyResult
          key={`${result.idempotency_key}-${i}`}
          result={result}
          onReplay={i === 0 ? handleReplay : undefined}
        />
      ))}
    </div>
  );
}

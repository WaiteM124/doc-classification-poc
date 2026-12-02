"use client";

import { useState, useEffect, useCallback } from "react";
import { getReviewQueue, getVerifiedLabels, decideReview } from "@/lib/api";
import type { ReviewQueueItem, VerifiedLabel } from "@/lib/api";
import { Badge, Card, Spinner } from "@/components/ui";

const CATEGORIES = [
  "Contract", "Invoice", "Employee Grievance", "Policy Query",
  "Compliance Report", "Health & Safety Incident", "Disciplinary / HR Case",
  "Employment Tribunal Notice", "Client Onboarding / KYC",
  "Insurance Certificate", "Supplier Agreement", "General Correspondence",
];

export function ReviewQueueTab() {
  const [queue, setQueue] = useState<ReviewQueueItem[]>([]);
  const [verified, setVerified] = useState<VerifiedLabel[]>([]);
  const [loading, setLoading] = useState(true);
  const [correcting, setCorrecting] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [q, v] = await Promise.all([getReviewQueue(), getVerifiedLabels()]);
    setQueue(q);
    setVerified(v);
  }, []);

  useEffect(() => {
    refresh().finally(() => setLoading(false));
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const decide = async (id: string, action: "confirm" | "correct") => {
    setBusy(id);
    try {
      await decideReview(id, action, correcting[id]);
      await refresh();
    } catch (e) { console.error(e); }
    finally { setBusy(null); }
  };

  if (loading) return <div className="text-center py-16 text-gray-400 flex justify-center gap-2"><Spinner /> Loading…</div>;

  return (
    <div className="space-y-8">
      {/* Pending queue */}
      <div>
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-sm font-semibold text-[#1E1B2E]">Pending Review</h2>
          <span className="text-xs bg-[#FF4D4F] text-white rounded-full px-2 py-0.5 font-bold">{queue.length}</span>
          <p className="text-xs text-gray-400 ml-auto">Auto-refreshes every 5 s</p>
        </div>

        {queue.length === 0 ? (
          <Card className="p-10 text-center">
            <p className="text-sm text-gray-400">No items pending review.</p>
            <p className="text-xs text-gray-300 mt-1">Classify a document on the Live Triage tab to populate the queue.</p>
          </Card>
        ) : (
          <div className="space-y-3">
            {queue.map((item) => (
              <Card key={item.id} className="p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-[#1E1B2E] truncate">{item.filename}</p>
                    <div className="flex flex-wrap items-center gap-2 mt-1">
                      <span className="text-sm font-medium text-[#5B1F69]">{item.predicted_class}</span>
                      <span className="text-xs text-gray-400">
                        {(item.calibrated_score * 100).toFixed(1)}%
                        {item.threshold != null && ` < ${(item.threshold * 100).toFixed(0)}% threshold`}
                      </span>
                    </div>
                    {item.top2.length > 1 && (
                      <p className="text-xs text-gray-400 mt-0.5">
                        2nd: {item.top2[1]?.[0]} ({((item.top2[1]?.[1] ?? 0) * 100).toFixed(1)}%)
                      </p>
                    )}
                    {item.tier2_rationale && (
                      <p className="text-xs text-orange-600 mt-1 italic">{item.tier2_rationale}</p>
                    )}
                  </div>
                  <Badge variant="review">Review</Badge>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <select
                    value={correcting[item.id] ?? ""}
                    onChange={(e) => setCorrecting((p) => ({ ...p, [item.id]: e.target.value }))}
                    className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#5B1F69] bg-white"
                  >
                    <option value="">Correct class…</option>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <button
                    onClick={() => decide(item.id, "confirm")}
                    disabled={busy === item.id}
                    className="px-3 py-1.5 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors disabled:opacity-50"
                  >
                    ✓ Confirm
                  </button>
                  <button
                    onClick={() => decide(item.id, "correct")}
                    disabled={busy === item.id || !correcting[item.id]}
                    className="px-3 py-1.5 text-xs font-semibold bg-orange-50 text-orange-800 border border-orange-200 rounded-lg hover:bg-orange-100 transition-colors disabled:opacity-50"
                  >
                    ✎ Correct
                  </button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Verified label store */}
      <div>
        <h2 className="text-sm font-semibold text-[#1E1B2E] mb-4">
          Verified Label Store
          <span className="ml-2 text-xs font-normal text-gray-400">({verified.length} records)</span>
        </h2>
        {verified.length === 0 ? (
          <Card className="p-8 text-center">
            <p className="text-sm text-gray-400">No verified labels yet.</p>
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    {["File", "Predicted", "Verified", "Action", "Reviewer", "Model", "Policy", "Time"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left font-semibold text-gray-500 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {verified.map((v) => (
                    <tr key={v.id} className="hover:bg-gray-50">
                      <td className="px-4 py-2.5 max-w-32 truncate text-gray-700">{v.filename}</td>
                      <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">{v.original_predicted_class}</td>
                      <td className="px-4 py-2.5 font-semibold text-[#5B1F69] whitespace-nowrap">{v.verified_class}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={v.action === "confirm" ? "auto" : "amber"}>{v.action}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-gray-500">{v.reviewer}</td>
                      <td className="px-4 py-2.5 text-gray-400 whitespace-nowrap">{v.model_version}</td>
                      <td className="px-4 py-2.5 text-gray-400">{v.policy_version}</td>
                      <td className="px-4 py-2.5 text-gray-400 whitespace-nowrap">
                        {new Date(v.timestamp).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

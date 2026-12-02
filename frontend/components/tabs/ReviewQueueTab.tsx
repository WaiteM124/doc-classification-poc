"use client";

import { useState, useEffect, useCallback } from "react";
import { getReviewQueue, getVerifiedLabels, decideReview } from "@/lib/api";
import type { ReviewQueueItem, VerifiedLabel } from "@/lib/api";
import { Badge } from "@/components/Badge";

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
    const interval = setInterval(refresh, 5000);
    return () => clearInterval(interval);
  }, [refresh]);

  const handleDecide = async (
    id: string,
    action: "confirm" | "correct"
  ) => {
    setBusy(id);
    try {
      await decideReview(id, action, correcting[id]);
      await refresh();
    } catch (e) {
      console.error(e);
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <div className="text-center py-16 text-gray-400">Loading…</div>;

  return (
    <div className="space-y-8">
      {/* Pending queue */}
      <div>
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-base font-semibold text-[#1E1B2E]">Pending Review</h2>
          <span className="text-xs bg-[#FF4D4F] text-white rounded-full px-2 py-0.5 font-medium">
            {queue.length}
          </span>
        </div>

        {queue.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-gray-400">
            No items pending review
          </div>
        ) : (
          <div className="space-y-4">
            {queue.map((item) => (
              <div key={item.id} className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-[#1E1B2E] truncate">{item.filename}</p>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <span className="text-sm text-[#5B1F69] font-semibold">{item.predicted_class}</span>
                      <span className="text-xs text-gray-400">
                        {(item.calibrated_score * 100).toFixed(1)}% &lt; {((item.threshold ?? 0) * 100).toFixed(0)}% threshold
                      </span>
                    </div>
                    {item.top2.length > 1 && (
                      <p className="text-xs text-gray-500 mt-1">
                        Alt: {item.top2[1]?.[0]} ({(item.top2[1]?.[1] ?? 0 * 100).toFixed(1)}%)
                      </p>
                    )}
                    {item.tier2_rationale && (
                      <p className="text-xs text-orange-600 mt-1 italic">{item.tier2_rationale}</p>
                    )}
                  </div>
                  <Badge variant="review">Review</Badge>
                </div>

                {/* Correct class dropdown */}
                <div className="mt-3 flex items-center gap-2 flex-wrap">
                  <select
                    value={correcting[item.id] ?? ""}
                    onChange={(e) =>
                      setCorrecting((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#5B1F69]"
                  >
                    <option value="">Correct to…</option>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => handleDecide(item.id, "confirm")}
                    disabled={busy === item.id}
                    className="px-3 py-1.5 text-xs font-medium bg-emerald-100 text-emerald-800 rounded-lg hover:bg-emerald-200 transition-colors disabled:opacity-50"
                  >
                    ✓ Confirm
                  </button>
                  <button
                    onClick={() => handleDecide(item.id, "correct")}
                    disabled={busy === item.id || !correcting[item.id]}
                    className="px-3 py-1.5 text-xs font-medium bg-orange-100 text-orange-800 rounded-lg hover:bg-orange-200 transition-colors disabled:opacity-50"
                  >
                    ✎ Correct
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Verified label store */}
      <div>
        <h2 className="text-base font-semibold text-[#1E1B2E] mb-4">Verified Label Store</h2>
        {verified.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-gray-400">
            No verified labels yet
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  {["File", "Predicted", "Verified", "Action", "Reviewer", "Model", "Policy", "Timestamp"].map((h) => (
                    <th key={h} className="px-4 py-3 text-left font-semibold text-gray-600">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {verified.map((v) => (
                  <tr key={v.id} className="hover:bg-gray-50">
                    <td className="px-4 py-2.5 max-w-32 truncate text-gray-700">{v.filename}</td>
                    <td className="px-4 py-2.5 text-gray-500">{v.original_predicted_class}</td>
                    <td className="px-4 py-2.5 font-medium text-[#5B1F69]">{v.verified_class}</td>
                    <td className="px-4 py-2.5">
                      <Badge variant={v.action === "confirm" ? "auto" : "tier2"}>
                        {v.action}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-gray-500">{v.reviewer}</td>
                    <td className="px-4 py-2.5 text-gray-400">{v.model_version}</td>
                    <td className="px-4 py-2.5 text-gray-400">{v.policy_version}</td>
                    <td className="px-4 py-2.5 text-gray-400">
                      {new Date(v.timestamp).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

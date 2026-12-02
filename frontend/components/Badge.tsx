"use client";

type BadgeVariant = "auto" | "review" | "tier1" | "tier2" | "failed" | "default";

const styles: Record<BadgeVariant, string> = {
  auto: "bg-emerald-100 text-emerald-800 border border-emerald-200",
  review: "bg-red-50 text-[#FF4D4F] border border-red-200",
  tier1: "bg-purple-50 text-[#5B1F69] border border-purple-200",
  tier2: "bg-orange-50 text-orange-700 border border-orange-200",
  failed: "bg-gray-100 text-gray-600 border border-gray-200",
  default: "bg-slate-100 text-slate-700 border border-slate-200",
};

export function Badge({
  children,
  variant = "default",
}: {
  children: React.ReactNode;
  variant?: BadgeVariant;
}) {
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${styles[variant]}`}>
      {children}
    </span>
  );
}

export function routeVariant(decision: string): BadgeVariant {
  return decision === "auto_route" ? "auto" : "review";
}

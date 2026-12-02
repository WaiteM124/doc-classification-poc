"use client";

/** Shared atomic UI components for the doc-classification POC. */

type BadgeVariant = "auto" | "review" | "tier1" | "tier2" | "failed" | "muted" | "amber";

const badgeStyles: Record<BadgeVariant, string> = {
  auto: "bg-emerald-50 text-emerald-800 border border-emerald-200",
  review: "bg-red-50 text-red-700 border border-red-200",
  tier1: "bg-purple-50 text-purple-700 border border-purple-200",
  tier2: "bg-orange-50 text-orange-700 border border-orange-200",
  failed: "bg-gray-100 text-gray-500 border border-gray-200",
  muted: "bg-slate-100 text-slate-600 border border-slate-200",
  amber: "bg-amber-50 text-amber-700 border border-amber-200",
};

export function Badge({
  children,
  variant = "muted",
  size = "sm",
}: {
  children: React.ReactNode;
  variant?: BadgeVariant;
  size?: "xs" | "sm";
}) {
  const sz = size === "xs" ? "text-[10px] px-1.5 py-0" : "text-xs px-2.5 py-0.5";
  return (
    <span className={`inline-flex items-center rounded-full font-medium ${sz} ${badgeStyles[variant]}`}>
      {children}
    </span>
  );
}

export function routeBadge(decision: string) {
  if (decision === "auto_route") return <Badge variant="auto">Auto-routed</Badge>;
  return <Badge variant="review">Human Review</Badge>;
}

export function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`bg-white border border-slate-200 rounded-2xl shadow-sm ${className}`}>
      {children}
    </div>
  );
}

export function KpiTile({
  label,
  value,
  sub,
  color = "plum",
}: {
  label: string;
  value: string;
  sub?: string;
  color?: "plum" | "emerald" | "coral" | "slate";
}) {
  const textColor = {
    plum: "text-[#5B1F69]",
    emerald: "text-emerald-600",
    coral: "text-[#FF4D4F]",
    slate: "text-slate-700",
  }[color];
  return (
    <Card className="p-4">
      <p className="text-xs text-gray-500 font-medium mb-1">{label}</p>
      <p className={`text-2xl font-bold ${textColor}`}>{value}</p>
      {sub && <p className="text-[10px] text-gray-400 mt-0.5">{sub}</p>}
    </Card>
  );
}

export function Spinner() {
  return (
    <span className="inline-block w-4 h-4 border-2 border-[#5B1F69] border-t-transparent rounded-full animate-spin" />
  );
}

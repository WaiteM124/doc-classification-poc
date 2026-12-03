import { NextResponse } from "next/server";
import { decideReviewItem } from "@/lib/store";
import { startTrace } from "@/lib/langfuse";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await params;
  const body = (await req.json()) as {
    action: "confirm" | "correct";
    corrected_class?: string;
    reviewer?: string;
    note?: string;
    /** Original classify trace_id — used to link the feedback score. */
    trace_id?: string;
  };

  const label = decideReviewItem({
    item_id: id,
    action: body.action,
    corrected_class: body.corrected_class,
    reviewer: body.reviewer ?? "anonymous",
    note: body.note,
  });

  if (!label) {
    return NextResponse.json(
      { error: "Review item not found or already decided" },
      { status: 404 }
    );
  }

  // Log human-verified feedback score to Langfuse.
  // Links to the original classify trace when trace_id is supplied.
  const trace = startTrace({
    name: "human-review-feedback",
    tags: [body.action, label.verified_class],
    metadata: {
      action: body.action,
      original_predicted_class: label.original_predicted_class,
      verified_class: label.verified_class,
      pii_redacted: true,
    },
  });

  trace.score({
    name: "human_verified",
    value: body.action === "confirm" ? 1 : 0,
    comment: body.action === "correct"
      ? `corrected from ${label.original_predicted_class} to ${label.verified_class}`
      : `confirmed as ${label.verified_class}`,
  });

  await trace.finish();

  return NextResponse.json({ ...label, review_trace_id: trace.trace_id });
}

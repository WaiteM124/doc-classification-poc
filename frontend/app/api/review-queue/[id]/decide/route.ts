import { NextResponse } from "next/server";
import { decideReviewItem } from "@/lib/store";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await params;
  const body = await req.json() as {
    action: "confirm" | "correct";
    corrected_class?: string;
    reviewer?: string;
    note?: string;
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

  return NextResponse.json(label);
}

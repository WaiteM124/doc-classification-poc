import { NextResponse } from "next/server";
import { listVerifiedLabels } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(listVerifiedLabels());
}

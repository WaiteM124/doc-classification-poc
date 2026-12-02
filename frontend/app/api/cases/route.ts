import { NextResponse } from "next/server";
import { listCases } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(listCases());
}

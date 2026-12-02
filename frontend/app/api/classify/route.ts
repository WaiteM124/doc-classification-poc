import { NextResponse } from "next/server";
import { runPipeline } from "@/lib/pipeline";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<NextResponse> {
  const form = await req.formData();
  const file = form.get("file") as File | null;
  if (!file) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const result = await runPipeline(file.name, data);
  return NextResponse.json(result);
}

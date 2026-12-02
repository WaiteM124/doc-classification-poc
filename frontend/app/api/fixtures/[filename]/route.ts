import { NextResponse } from "next/server";
import path from "path";
import fs from "fs";

const FIXTURES_DIR = path.resolve(process.cwd(), "../corpus/fixtures");

const MIME_MAP: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain",
  ".png": "image/png",
  ".jpg": "image/jpeg",
};

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ filename: string }> }
): Promise<NextResponse> {
  const { filename } = await params;
  // Sanitise: no path traversal
  const safe = path.basename(filename);
  const filePath = path.join(FIXTURES_DIR, safe);

  if (!filePath.startsWith(FIXTURES_DIR) || !fs.existsSync(filePath)) {
    return new NextResponse("Not found", { status: 404 });
  }

  const ext = path.extname(safe).toLowerCase();
  const contentType = MIME_MAP[ext] ?? "application/octet-stream";
  const buffer = fs.readFileSync(filePath);

  return new NextResponse(buffer, {
    headers: { "Content-Type": contentType },
  });
}

import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile } from "fs/promises";
import path from "path";

const PDF_DIR = path.join(process.cwd(), ".workspace_data", "pdfs");
const BACKEND_PDF_DIR = path.resolve(
  process.cwd(),
  "..",
  "backend",
  "storage",
  "references"
);

/**
 * Saves uploaded reference PDFs persistently to both frontend workspace storage
 * and the Python FastAPI `storage/references` folder so files never disappear on refresh.
 */
export async function POST(req: NextRequest) {
  await mkdir(PDF_DIR, { recursive: true });
  await mkdir(BACKEND_PDF_DIR, { recursive: true });

  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Missing PDF file." }, { status: 400 });
  }

  const safeName = path.basename(file.name);
  const bytes = Buffer.from(await file.arrayBuffer());

  await writeFile(path.join(PDF_DIR, safeName), bytes);
  await writeFile(path.join(BACKEND_PDF_DIR, safeName), bytes);

  return NextResponse.json({
    name: safeName,
    sizeBytes: bytes.length,
    pdfUrl: `/api/workspace/pdf/${encodeURIComponent(safeName)}`,
  });
}

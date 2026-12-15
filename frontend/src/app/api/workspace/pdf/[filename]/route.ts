import { NextRequest, NextResponse } from "next/server";
import { access, readFile, rename, rm } from "fs/promises";
import path from "path";

const PDF_DIR = path.join(process.cwd(), ".workspace_data", "pdfs");
const BACKEND_PDF_DIR = path.resolve(
  process.cwd(),
  "..",
  "backend",
  "storage",
  "references"
);

export async function GET(
  _req: NextRequest,
  context: { params: { filename: string } }
) {
  const safeName = path.basename(decodeURIComponent(context.params.filename));
  const candidates = [
    path.join(PDF_DIR, safeName),
    path.join(BACKEND_PDF_DIR, safeName),
  ];

  for (const candidate of candidates) {
    try {
      await access(candidate);
      const data = await readFile(candidate);
      return new NextResponse(new Uint8Array(data), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="${safeName}"`,
          "Cache-Control": "no-cache",
        },
      });
    } catch {
      continue;
    }
  }

  return NextResponse.json({ error: "PDF not found." }, { status: 404 });
}

export async function PATCH(
  req: NextRequest,
  context: { params: { filename: string } }
) {
  const oldName = path.basename(decodeURIComponent(context.params.filename));
  const { newName } = (await req.json()) as { newName?: string };
  if (!newName) {
    return NextResponse.json({ error: "Missing newName." }, { status: 400 });
  }
  const safeNew = path.basename(newName);

  for (const dir of [PDF_DIR, BACKEND_PDF_DIR]) {
    try {
      await rename(path.join(dir, oldName), path.join(dir, safeNew));
    } catch {
      // Ignore if absent in one of the mirrors
    }
  }

  return NextResponse.json({
    name: safeNew,
    pdfUrl: `/api/workspace/pdf/${encodeURIComponent(safeNew)}`,
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: { filename: string } }
) {
  const safeName = path.basename(decodeURIComponent(context.params.filename));
  for (const dir of [PDF_DIR, BACKEND_PDF_DIR]) {
    await rm(path.join(dir, safeName), { force: true }).catch(() => {});
  }
  return NextResponse.json({ deleted: safeName });
}

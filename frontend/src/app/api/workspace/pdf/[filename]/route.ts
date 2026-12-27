import { NextRequest, NextResponse } from "next/server";
import { access, readFile, rename, rm } from "fs/promises";
import path from "path";
import {
  deletePdfFromSupabaseStorage,
  downloadPdfFromSupabaseStorage,
  isSupabaseStorageEnabled,
} from "@/lib/supabaseStorage";

export const runtime = "nodejs";
export const maxDuration = 30;

const PDF_DIR = path.join(process.cwd(), ".workspace_data", "pdfs");
const BACKEND_PDF_DIR = path.resolve(
  process.cwd(),
  "..",
  "backend",
  "storage",
  "references"
);

export async function GET(
  req: NextRequest,
  context: { params: { filename: string } }
) {
  const safeName = path.basename(decodeURIComponent(context.params.filename));
  const rawProjectId = req.nextUrl.searchParams.get("projectId") || "default";
  const projectId = rawProjectId.replace(/[^a-zA-Z0-9_-]/g, "") || "default";

  // 1. Cloud Mode: stream directly from Supabase Storage
  if (isSupabaseStorageEnabled()) {
    try {
      const data = await downloadPdfFromSupabaseStorage(projectId, safeName);
      if (data) {
        return new NextResponse(new Uint8Array(data), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `inline; filename="${safeName}"`,
            "Cache-Control": "private, max-age=3600",
          },
        });
      }
    } catch {
      // Fall through to local disk check if running locally with Supabase env
    }
  }

  // 2. Local Disk Mode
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
  req: NextRequest,
  context: { params: { filename: string } }
) {
  const safeName = path.basename(decodeURIComponent(context.params.filename));
  const rawProjectId = req.nextUrl.searchParams.get("projectId") || "default";
  const projectId = rawProjectId.replace(/[^a-zA-Z0-9_-]/g, "") || "default";

  if (isSupabaseStorageEnabled()) {
    await deletePdfFromSupabaseStorage(projectId, safeName);
  }

  for (const dir of [PDF_DIR, BACKEND_PDF_DIR]) {
    await rm(path.join(dir, safeName), { force: true }).catch(() => {});
  }
  return NextResponse.json({ deleted: safeName });
}

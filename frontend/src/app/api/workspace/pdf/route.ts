import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import {
  createSignedPdfUploadUrl,
  isSupabaseStorageEnabled,
  uploadPdfToSupabaseStorage,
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

/**
 * Saves uploaded reference PDFs persistently:
 * - Cloud Mode (Vercel + Supabase): stores binary PDFs in Supabase Storage (`reference-pdfs` bucket)
 *   or issues a direct Signed Upload URL for large PDFs (> 3.5 MB) to bypass Vercel's 4.5 MB limit.
 * - Local Mode: saves to `.workspace_data/pdfs` and `backend/storage/references`.
 */
export async function POST(req: NextRequest) {
  const contentType = req.headers.get("content-type") ?? "";

  // Signed upload URL flow for large PDFs (> 3.5 MB) directly from browser -> Supabase Storage
  if (contentType.includes("application/json")) {
    try {
      const body = (await req.json()) as {
        action?: string;
        projectId?: string;
        filename?: string;
      };
      if (body.action === "signed-upload" && body.filename) {
        if (!isSupabaseStorageEnabled()) {
          return NextResponse.json(
            { error: "Supabase Storage tidak aktif." },
            { status: 400 }
          );
        }
        const safeName = path.basename(body.filename);
        const projectId = (body.projectId || "default").replace(
          /[^a-zA-Z0-9_-]/g,
          ""
        );
        const signed = await createSignedPdfUploadUrl(projectId, safeName);
        return NextResponse.json({
          ok: true,
          uploadUrl: signed.uploadUrl,
          token: signed.token,
          pdfUrl: `/api/workspace/pdf/${encodeURIComponent(
            safeName
          )}?projectId=${encodeURIComponent(projectId)}`,
        });
      }
      return NextResponse.json({ error: "Aksi tidak dikenali." }, { status: 400 });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Gagal membuat signed upload URL.",
        },
        { status: 500 }
      );
    }
  }

  const formData = await req.formData();
  const file = formData.get("file");
  const rawProjectId = String(formData.get("projectId") ?? "default");
  const projectId = rawProjectId.replace(/[^a-zA-Z0-9_-]/g, "") || "default";

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Missing PDF file." }, { status: 400 });
  }

  const safeName = path.basename(file.name);
  const bytes = Buffer.from(await file.arrayBuffer());

  // Cloud Mode: Supabase Storage
  if (isSupabaseStorageEnabled()) {
    try {
      await uploadPdfToSupabaseStorage(projectId, safeName, bytes);
      return NextResponse.json({
        name: safeName,
        sizeBytes: bytes.length,
        storage: "supabase",
        pdfUrl: `/api/workspace/pdf/${encodeURIComponent(
          safeName
        )}?projectId=${encodeURIComponent(projectId)}`,
      });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Gagal menyimpan PDF ke Supabase Storage.",
        },
        { status: 500 }
      );
    }
  }

  // Local Mode fallback
  await mkdir(PDF_DIR, { recursive: true });
  await mkdir(BACKEND_PDF_DIR, { recursive: true });

  await writeFile(path.join(PDF_DIR, safeName), bytes);
  await writeFile(path.join(BACKEND_PDF_DIR, safeName), bytes);

  return NextResponse.json({
    name: safeName,
    sizeBytes: bytes.length,
    storage: "local",
    pdfUrl: `/api/workspace/pdf/${encodeURIComponent(safeName)}`,
  });
}

import { NextRequest, NextResponse } from "next/server";
import { mkdir, rename, rm, unlink, writeFile } from "fs/promises";
import path from "path";
import os from "os";

function expandTilde(filepath: string): string {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path.join(os.homedir(), filepath.slice(1));
  }
  return filepath;
}

const PYTHON_ENDPOINTS = [
  process.env.NLP_API_URL,
  "http://127.0.0.1:8000",
  "http://localhost:8000",
].filter(Boolean) as string[];

async function mapCitationKeyToNLP(citationKey: string, filename: string, localPath: string) {
  if (!citationKey.trim()) return;
  const form = new FormData();
  form.append("citation_key", citationKey);
  form.append("pdf_filename", filename);
  form.append("local_path", localPath);

  for (const base of PYTHON_ENDPOINTS) {
    try {
      await fetch(`${base}/api/references/map`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(5000),
      });
      return;
    } catch {
      // next
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "";

    // 1. Tangani Upload File PDF ke Folder Disk Asli (multipart/form-data)
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const rawPdfFolder = form.get("pdfFolderPath") as string | null;
      if (!rawPdfFolder?.trim()) {
        return NextResponse.json(
          { error: "pdfFolderPath tidak boleh kosong." },
          { status: 400 }
        );
      }

      const file = form.get("file") as File | null;
      if (!file) {
        return NextResponse.json(
          { error: "File PDF tidak ditemukan dalam form data." },
          { status: 400 }
        );
      }

      const subFolder = (form.get("folder") as string | null)?.trim() || undefined;
      const citationKey = (form.get("citation_key") as string | null)?.trim() || undefined;

      const resolvedRoot = path.resolve(expandTilde(rawPdfFolder.trim()));
      const targetDir = subFolder ? path.join(resolvedRoot, subFolder) : resolvedRoot;
      await mkdir(targetDir, { recursive: true });

      const targetPath = path.join(targetDir, path.basename(file.name));
      const arrayBuffer = await file.arrayBuffer();
      await writeFile(targetPath, Buffer.from(arrayBuffer));

      if (citationKey) {
        await mapCitationKeyToNLP(citationKey, file.name, targetPath);
      }

      return NextResponse.json({
        ok: true,
        success: true,
        localPath: targetPath,
        name: file.name,
        sizeBytes: arrayBuffer.byteLength,
        folder: subFolder,
      });
    }

    // 2. Tangani Aksi JSON (rename, delete, move, create-folder, dll.)
    const body = await req.json();
    const rawPdfFolder = (body.pdfFolderPath || body.folderPath)?.trim();
    if (!rawPdfFolder) {
      return NextResponse.json(
        { error: "pdfFolderPath tidak boleh kosong." },
        { status: 400 }
      );
    }

    const resolvedRoot = path.resolve(expandTilde(rawPdfFolder));

    if (body.action === "rename-file" && body.oldName && body.newName) {
      const oldDir = body.folder
        ? path.join(resolvedRoot, body.folder)
        : resolvedRoot;
      const newDir = body.newFolder
        ? path.join(resolvedRoot, body.newFolder)
        : oldDir;
      await mkdir(newDir, { recursive: true });

      const oldPath = body.localPath && body.localPath.endsWith(body.oldName)
        ? body.localPath
        : path.join(oldDir, path.basename(body.oldName));
      const newPath = path.join(newDir, path.basename(body.newName));

      await rename(oldPath, newPath);

      if (body.citationKey) {
        await mapCitationKeyToNLP(body.citationKey, body.newName, newPath);
      }

      return NextResponse.json({
        ok: true,
        success: true,
        localPath: newPath,
        name: body.newName,
      });
    }

    if (body.action === "delete-file" && (body.name || body.localPath)) {
      const targetPath = body.localPath
        ? body.localPath
        : path.join(
            body.folder ? path.join(resolvedRoot, body.folder) : resolvedRoot,
            path.basename(body.name)
          );

      await unlink(targetPath).catch(() => {});
      return NextResponse.json({ ok: true, success: true });
    }

    if (body.action === "move-file" && body.name) {
      const oldDir = body.oldFolder
        ? path.join(resolvedRoot, body.oldFolder)
        : resolvedRoot;
      const newDir = body.newFolder
        ? path.join(resolvedRoot, body.newFolder)
        : resolvedRoot;
      await mkdir(newDir, { recursive: true });

      const oldPath = body.localPath || path.join(oldDir, path.basename(body.name));
      const newPath = path.join(newDir, path.basename(body.name));

      await rename(oldPath, newPath);
      return NextResponse.json({
        ok: true,
        success: true,
        localPath: newPath,
        folder: body.newFolder,
      });
    }

    const targetFolderName = (body.folderName || body.name)?.trim();

    if (body.action === "create-folder" && targetFolderName) {
      const targetDir = path.join(resolvedRoot, targetFolderName);
      await mkdir(targetDir, { recursive: true });
      return NextResponse.json({
        ok: true,
        success: true,
        targetDir,
      });
    }

    const oldFolderName = (body.oldFolder || body.oldName)?.trim();
    const newFolderName = (body.newFolder || body.newName)?.trim();

    if (body.action === "rename-folder" && oldFolderName && newFolderName) {
      const oldDir = path.join(resolvedRoot, oldFolderName);
      const newDir = path.join(resolvedRoot, newFolderName);
      await rename(oldDir, newDir);
      return NextResponse.json({
        ok: true,
        success: true,
        newDir,
      });
    }

    if (body.action === "delete-folder" && targetFolderName) {
      const targetDir = path.join(resolvedRoot, targetFolderName);
      await rm(targetDir, { recursive: true, force: true }).catch(() => {});
      return NextResponse.json({
        ok: true,
        success: true,
      });
    }

    return NextResponse.json(
      { error: "Aksi PDF disk sync tidak dikenali." },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal menyinkronkan operasi PDF ke folder lokal.",
      },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { readdir, readFile, stat } from "fs/promises";
import path from "path";
import os from "os";
import { FileKind, ProjectFile } from "@/types/project";

function expandTilde(filepath: string): string {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path.join(os.homedir(), filepath.slice(1));
  }
  return filepath;
}

const IGNORED_DIRS = new Set([
  ".git",
  ".github",
  ".vscode",
  ".idea",
  "node_modules",
  ".cache",
  ".gemini",
  ".workspace_data",
  "dist",
  "build",
  "__pycache__",
]);

const LATEX_EXTENSIONS = new Set([".tex", ".sty", ".cls", ".bib"]);
const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".eps",
]);

function classifyKind(filename: string): FileKind | null {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".tex") return "tex";
  if (ext === ".bib") return "bib";
  if (ext === ".sty" || ext === ".cls") return "sty";
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (ext === ".pdf") return "asset-pdf";
  return null;
}

export async function GET(req: NextRequest) {
  const rawPath = req.nextUrl.searchParams.get("path")?.trim();
  if (!rawPath) {
    return NextResponse.json(
      { error: "Parameter 'path' folder project tidak boleh kosong." },
      { status: 400 }
    );
  }

  const resolvedRoot = path.resolve(expandTilde(rawPath));

  try {
    const rootStat = await stat(resolvedRoot);
    if (!rootStat.isDirectory()) {
      return NextResponse.json(
        { error: `Path "${resolvedRoot}" adalah file, bukan folder direktori.` },
        { status: 400 }
      );
    }
  } catch (err) {
    const errCode = (err as { code?: string })?.code;
    const isPerm =
      errCode === "EPERM" ||
      errCode === "EACCES" ||
      /operation not permitted|permission denied/i.test(String(err));

    return NextResponse.json(
      {
        error: isPerm
          ? `Akses ke "${resolvedRoot}" dibatasi oleh privasi macOS/Sandbox (EPERM). Silakan gunakan tombol "Buka via Finder" untuk mengimpor proyek ini.`
          : `Folder project tidak ditemukan di path: "${resolvedRoot}".`,
        isPermissionBlocked: isPerm,
        blockedPath: resolvedRoot,
      },
      { status: isPerm ? 403 : 404 }
    );
  }

  const projectFiles: ProjectFile[] = [];
  const foldersSet = new Set<string>();

  const scanDir = async (currentDir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        const relativeFromRoot = path.relative(resolvedRoot, fullPath);
        if (relativeFromRoot && relativeFromRoot !== ".") {
          foldersSet.add(relativeFromRoot);
        }
        await scanDir(fullPath);
      } else if (entry.isFile()) {
        const kind = classifyKind(entry.name);
        if (!kind) continue;

        const relativeFromRoot = path.relative(resolvedRoot, currentDir);
        const folderName =
          relativeFromRoot && relativeFromRoot !== "."
            ? relativeFromRoot
            : undefined;

        let content: string | undefined = undefined;
        let sizeBytes = 0;

        try {
          const fStat = await stat(fullPath);
          sizeBytes = fStat.size;

          if (kind === "tex" || kind === "bib" || kind === "sty") {
            // Read text files up to 10MB
            if (sizeBytes < 10 * 1024 * 1024) {
              content = await readFile(fullPath, "utf-8");
            } else {
              content = "% File terlalu besar untuk dimuat secara otomatis.\n";
            }
          }
        } catch {
          // ignore unreadable
        }

        const id = `file-disk-${Buffer.from(fullPath).toString("base64url").slice(0, 32)}`;
        const assetUrl =
          kind === "image"
            ? `/api/workspace/local-asset?path=${encodeURIComponent(fullPath)}`
            : kind === "asset-pdf"
            ? `/api/workspace/local-pdf?path=${encodeURIComponent(fullPath)}`
            : undefined;

        projectFiles.push({
          id,
          name: entry.name,
          kind,
          folder: folderName,
          content,
          localPath: fullPath,
          assetUrl,
          sizeBytes,
        });
      }
    }
  };

  await scanDir(resolvedRoot);

  // Detect main document
  let mainDocumentFileId: string | undefined = undefined;
  const mainByName = projectFiles.find(
    (f) => f.kind === "tex" && f.name.toLowerCase() === "main.tex"
  );
  if (mainByName) {
    mainDocumentFileId = mainByName.id;
  } else {
    const docClass = projectFiles.find(
      (f) => f.kind === "tex" && f.content && /\\documentclass\b/.test(f.content)
    );
    if (docClass) {
      mainDocumentFileId = docClass.id;
    } else {
      const firstTex = projectFiles.find((f) => f.kind === "tex");
      if (firstTex) mainDocumentFileId = firstTex.id;
    }
  }

  return NextResponse.json({
    ok: true,
    success: true,
    projectPath: resolvedRoot,
    projectFolderPath: resolvedRoot,
    projectName: path.basename(resolvedRoot),
    files: projectFiles,
    latexFiles: projectFiles,
    folders: Array.from(foldersSet).sort(),
    latexFolders: Array.from(foldersSet).sort(),
    mainDocumentFileId: mainDocumentFileId ?? null,
  });
}

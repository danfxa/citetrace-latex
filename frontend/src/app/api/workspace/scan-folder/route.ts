import { NextRequest, NextResponse } from "next/server";
import { readdir, stat } from "fs/promises";
import path from "path";
import os from "os";

interface ScannedPdfFile {
  name: string;
  localPath: string;
  folder?: string;
  sizeBytes: number;
}

function expandTilde(filepath: string): string {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path.join(os.homedir(), filepath.slice(1));
  }
  return filepath;
}

function getSystemPaths() {
  const home = os.homedir();
  return {
    cwd: process.cwd(),
    home,
    documents: path.join(home, "Documents"),
    downloads: path.join(home, "Downloads"),
    desktop: path.join(home, "Desktop"),
  };
}

export async function GET() {
  return NextResponse.json({
    suggestedPaths: getSystemPaths(),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      folderPath?: string;
      recursive?: boolean;
    };

    const rawPath = body.folderPath?.trim();
    if (!rawPath) {
      return NextResponse.json(
        { error: "Path folder tidak boleh kosong." },
        { status: 400 }
      );
    }

    const resolvedRoot = path.resolve(expandTilde(rawPath));
    const recursive = body.recursive !== false;

    let rootStat;
    try {
      rootStat = await stat(resolvedRoot);
    } catch (err) {
      const isPerm =
        (err as { code?: string })?.code === "EPERM" ||
        /operation not permitted|permission denied/i.test(String(err));

      return NextResponse.json(
        {
          error: isPerm
            ? `Akses ke "${resolvedRoot}" dibatasi oleh privasi macOS/Sandbox (EPERM). Silakan gunakan tab "Pilih Folder via Finder" di atas.`
            : `Folder tidak ditemukan di path: "${resolvedRoot}". Periksa kembali penulisan path.`,
          isPermissionBlocked: isPerm,
        },
        { status: isPerm ? 403 : 404 }
      );
    }

    if (!rootStat.isDirectory()) {
      return NextResponse.json(
        {
          error: `Path "${resolvedRoot}" adalah file, bukan folder direktori.`,
        },
        { status: 400 }
      );
    }

    const foundFiles: ScannedPdfFile[] = [];
    const detectedFoldersSet = new Set<string>();

    const walk = async (currentDir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      const subDirsToWalk: string[] = [];
      const pdfEntries: { name: string; fullPath: string }[] = [];

      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);

        if (entry.isDirectory()) {
          // Skip hidden directories and build caches
          if (
            entry.name.startsWith(".") ||
            entry.name === "node_modules" ||
            entry.name === ".git" ||
            entry.name === ".venv"
          ) {
            continue;
          }
          if (recursive) {
            subDirsToWalk.push(fullPath);
          }
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".pdf")) {
          pdfEntries.push({ name: entry.name, fullPath });
        }
      }

      const relativeFromRoot = path.relative(resolvedRoot, currentDir);
      const folderName =
        relativeFromRoot && relativeFromRoot !== "."
          ? relativeFromRoot
          : undefined;

      if (pdfEntries.length > 0) {
        if (folderName) detectedFoldersSet.add(folderName);
        const statted = await Promise.all(
          pdfEntries.map(async ({ name, fullPath }) => {
            let sizeBytes = 0;
            try {
              const fStat = await stat(fullPath);
              sizeBytes = fStat.size;
            } catch {
              // ignore
            }
            return {
              name,
              localPath: fullPath,
              folder: folderName,
              sizeBytes,
            };
          })
        );
        foundFiles.push(...statted);
      }

      if (subDirsToWalk.length > 0) {
        await Promise.all(subDirsToWalk.map((dir) => walk(dir)));
      }
    }

    await walk(resolvedRoot);

    return NextResponse.json({
      folderPath: resolvedRoot,
      folderName: path.basename(resolvedRoot),
      totalPdfs: foundFiles.length,
      detectedFolders: Array.from(detectedFoldersSet),
      files: foundFiles,
      suggestedPaths: getSystemPaths(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat memindai folder lokal.",
      },
      { status: 500 }
    );
  }
}

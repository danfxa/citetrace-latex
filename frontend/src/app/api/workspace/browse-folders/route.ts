import { NextRequest, NextResponse } from "next/server";
import { readdir, stat } from "fs/promises";
import path from "path";
import os from "os";

function expandTilde(filepath: string): string {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path.join(os.homedir(), filepath.slice(1));
  }
  return filepath;
}

export async function GET(req: NextRequest) {
  const rawPath = req.nextUrl.searchParams.get("path")?.trim();
  const home = os.homedir();
  const targetPath = rawPath ? path.resolve(expandTilde(rawPath)) : home;
  const parentPath =
    targetPath !== path.dirname(targetPath) ? path.dirname(targetPath) : null;

  try {
    const dirStat = await stat(targetPath);
    if (!dirStat.isDirectory()) {
      return NextResponse.json(
        { error: `"${targetPath}" bukan direktori.` },
        { status: 400 }
      );
    }

    let entries;
    try {
      entries = await readdir(targetPath, { withFileTypes: true });
    } catch (readErr) {
      const errCode = (readErr as { code?: string })?.code;
      const isPerm =
        errCode === "EPERM" ||
        errCode === "EACCES" ||
        /operation not permitted|permission denied/i.test(String(readErr));

      return NextResponse.json(
        {
          error: isPerm
            ? `Akses jelajah langsung ke "${targetPath}" dibatasi oleh izin keamanan/sandbox OS (EPERM). Silakan gunakan tombol "Buka via Finder" untuk memilih folder ini.`
            : `Gagal membaca isi folder: ${readErr instanceof Error ? readErr.message : String(readErr)}`,
          isPermissionBlocked: isPerm,
          blockedPath: targetPath,
          currentPath: targetPath,
          parentPath,
          subdirectories: [],
        },
        { status: isPerm ? 403 : 500 }
      );
    }

    const subdirectories: { name: string; fullPath: string }[] = [];

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        subdirectories.push({
          name: entry.name,
          fullPath: path.join(targetPath, entry.name),
        });
      }
    }

    subdirectories.sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json({
      currentPath: targetPath,
      parentPath,
      subdirectories,
      suggestedShortcuts: [
        { label: "Home (~)", path: home },
        { label: "Documents", path: path.join(home, "Documents") },
        { label: "Downloads", path: path.join(home, "Downloads") },
        { label: "Desktop", path: path.join(home, "Desktop") },
        { label: "Project CWD", path: process.cwd() },
      ],
    });
  } catch (err) {
    const errCode = (err as { code?: string })?.code;
    const isPerm =
      errCode === "EPERM" ||
      errCode === "EACCES" ||
      /operation not permitted|permission denied/i.test(String(err));

    return NextResponse.json(
      {
        error: isPerm
          ? `Akses jelajah langsung ke "${targetPath}" dibatasi oleh izin privasi macOS / Sandbox (EPERM). Silakan gunakan opsi "Buka via Finder".`
          : err instanceof Error
          ? err.message
          : "Gagal membaca direktori folder.",
        isPermissionBlocked: isPerm,
        blockedPath: targetPath,
        currentPath: targetPath,
        parentPath,
        subdirectories: [],
      },
      { status: isPerm ? 403 : 500 }
    );
  }
}

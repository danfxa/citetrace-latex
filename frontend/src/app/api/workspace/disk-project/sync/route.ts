import { NextRequest, NextResponse } from "next/server";
import { mkdir, readFile, rename, rm, unlink, writeFile } from "fs/promises";
import path from "path";
import os from "os";

function expandTilde(filepath: string): string {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path.join(os.homedir(), filepath.slice(1));
  }
  return filepath;
}

interface SyncFileItem {
  name: string;
  folder?: string;
  content?: string;
}

interface SyncPayload {
  projectPath?: string;
  folderPath?: string;
  action:
    | "save-all"
    | "write-file"
    | "create-file"
    | "rename-file"
    | "delete-file"
    | "create-folder"
    | "rename-folder"
    | "delete-folder";
  files?: SyncFileItem[];
  name?: string;
  fileName?: string;
  folder?: string;
  content?: string;
  oldName?: string;
  newName?: string;
  oldFolder?: string;
  newFolder?: string;
  folderName?: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as SyncPayload;
    const rawProjectPath = (body.projectPath || body.folderPath)?.trim();
    if (!rawProjectPath) {
      return NextResponse.json(
        { error: "projectPath atau folderPath tidak boleh kosong." },
        { status: 400 }
      );
    }

    const resolvedProject = path.resolve(expandTilde(rawProjectPath));

    if (body.action === "save-all" && Array.isArray(body.files)) {
      let savedCount = 0;
      const ensuredDirs = new Set<string>();
      await Promise.all(
        body.files.map(async (item) => {
          if (typeof item.content !== "string") return;
          const targetDir = item.folder
            ? path.join(resolvedProject, item.folder)
            : resolvedProject;
          if (!ensuredDirs.has(targetDir)) {
            ensuredDirs.add(targetDir);
            await mkdir(targetDir, { recursive: true });
          }
          const filePath = path.join(targetDir, path.basename(item.name));

          // Only write if changed
          try {
            const current = await readFile(filePath, "utf-8");
            if (current === item.content) return;
          } catch {
            // File does not exist yet or binary
          }

          await writeFile(filePath, item.content, "utf-8");
          savedCount++;
        })
      );
      return NextResponse.json({
        ok: true,
        savedCount,
        syncedAt: new Date().toISOString(),
      });
    }

    const activeFileName = (body.name || body.fileName)?.trim();

    if (body.action === "write-file" && activeFileName) {
      const targetDir = body.folder
        ? path.join(resolvedProject, body.folder)
        : resolvedProject;
      await mkdir(targetDir, { recursive: true });
      const filePath = path.join(targetDir, path.basename(activeFileName));
      await writeFile(filePath, body.content ?? "", "utf-8");
      return NextResponse.json({
        ok: true,
        filePath,
        syncedAt: new Date().toISOString(),
      });
    }

    if (body.action === "create-file" && activeFileName) {
      const targetDir = body.folder
        ? path.join(resolvedProject, body.folder)
        : resolvedProject;
      await mkdir(targetDir, { recursive: true });
      const filePath = path.join(targetDir, path.basename(activeFileName));
      await writeFile(filePath, body.content ?? "", "utf-8");
      return NextResponse.json({
        ok: true,
        filePath,
        localPath: filePath,
        syncedAt: new Date().toISOString(),
      });
    }

    if (body.action === "rename-file" && body.oldName && body.newName) {
      const oldDir = (body.folder || body.oldFolder)
        ? path.join(resolvedProject, (body.folder || body.oldFolder)!)
        : resolvedProject;
      const newDir = (body.newFolder || body.folder)
        ? path.join(resolvedProject, (body.newFolder || body.folder)!)
        : oldDir;
      await mkdir(newDir, { recursive: true });
      const oldPath = path.join(oldDir, path.basename(body.oldName));
      const newPath = path.join(newDir, path.basename(body.newName));
      await rename(oldPath, newPath);
      return NextResponse.json({
        ok: true,
        newPath,
        localPath: newPath,
        syncedAt: new Date().toISOString(),
      });
    }

    if (body.action === "delete-file" && activeFileName) {
      const targetDir = body.folder
        ? path.join(resolvedProject, body.folder)
        : resolvedProject;
      const filePath = path.join(targetDir, path.basename(activeFileName));
      await unlink(filePath).catch(() => {});
      return NextResponse.json({
        ok: true,
        syncedAt: new Date().toISOString(),
      });
    }

    const targetFolderName = (body.folderName || body.name)?.trim();

    if (body.action === "create-folder" && targetFolderName) {
      const targetDir = path.join(resolvedProject, targetFolderName);
      await mkdir(targetDir, { recursive: true });
      return NextResponse.json({
        ok: true,
        targetDir,
        syncedAt: new Date().toISOString(),
      });
    }

    const oldFolderName = (body.oldFolder || body.oldName)?.trim();
    const newFolderName = (body.newFolder || body.newName)?.trim();

    if (body.action === "rename-folder" && oldFolderName && newFolderName) {
      const oldPath = path.join(resolvedProject, oldFolderName);
      const newPath = path.join(resolvedProject, newFolderName);
      await rename(oldPath, newPath);
      return NextResponse.json({
        ok: true,
        newPath,
        syncedAt: new Date().toISOString(),
      });
    }

    if (body.action === "delete-folder" && targetFolderName) {
      const targetDir = path.join(resolvedProject, targetFolderName);
      await rm(targetDir, { recursive: true, force: true }).catch(() => {});
      return NextResponse.json({
        ok: true,
        syncedAt: new Date().toISOString(),
      });
    }

    return NextResponse.json(
      { error: "Aksi tidak dikenali atau parameter tidak lengkap." },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal menyinkronkan perubahan ke folder lokal.",
      },
      { status: 500 }
    );
  }
}

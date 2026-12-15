import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile } from "fs/promises";
import path from "path";

const ASSETS_DIR = path.join(process.cwd(), ".workspace_data", "assets");

/**
 * Stores uploaded LaTeX manuscript assets (images: .png, .jpg, .jpeg, .svg, .webp, .eps
 * and figure/attachment .pdf files) persistently on disk so `\includegraphics{...}` works
 * across refreshes and compilations.
 */
export async function POST(req: NextRequest) {
  await mkdir(ASSETS_DIR, { recursive: true });

  const formData = await req.formData();
  const file = formData.get("file");
  const projectId = String(formData.get("projectId") || "default").replace(
    /[^a-zA-Z0-9_-]/g,
    ""
  );

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Missing asset file." }, { status: 400 });
  }

  const baseName = path.basename(file.name);
  const storedName = `${projectId}__${baseName}`;
  const bytes = Buffer.from(await file.arrayBuffer());

  await writeFile(path.join(ASSETS_DIR, storedName), bytes);

  return NextResponse.json({
    name: baseName,
    storedAssetName: storedName,
    sizeBytes: bytes.length,
    assetUrl: `/api/workspace/asset/${encodeURIComponent(storedName)}`,
  });
}

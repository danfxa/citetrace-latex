import { NextRequest, NextResponse } from "next/server";
import { access, readFile, rename, rm } from "fs/promises";
import path from "path";

const ASSETS_DIR = path.join(process.cwd(), ".workspace_data", "assets");

function getMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".pdf")) return "application/pdf";
  return "application/octet-stream";
}

export async function GET(
  _req: NextRequest,
  context: { params: { filename: string } }
) {
  const safeStored = path.basename(decodeURIComponent(context.params.filename));
  const fullPath = path.join(ASSETS_DIR, safeStored);

  try {
    await access(fullPath);
    const data = await readFile(fullPath);
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": getMimeType(safeStored),
        "Cache-Control": "no-cache",
      },
    });
  } catch {
    return NextResponse.json({ error: "Asset not found." }, { status: 404 });
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: { filename: string } }
) {
  const oldStored = path.basename(decodeURIComponent(context.params.filename));
  const { newStoredName } = (await req.json()) as { newStoredName?: string };
  if (!newStoredName) {
    return NextResponse.json(
      { error: "Missing newStoredName." },
      { status: 400 }
    );
  }
  const safeNew = path.basename(newStoredName);

  try {
    await rename(
      path.join(ASSETS_DIR, oldStored),
      path.join(ASSETS_DIR, safeNew)
    );
  } catch {
    // Ignore if already renamed
  }

  return NextResponse.json({
    storedAssetName: safeNew,
    assetUrl: `/api/workspace/asset/${encodeURIComponent(safeNew)}`,
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: { filename: string } }
) {
  const safeStored = path.basename(decodeURIComponent(context.params.filename));
  await rm(path.join(ASSETS_DIR, safeStored), { force: true }).catch(() => {});
  return NextResponse.json({ deleted: safeStored });
}

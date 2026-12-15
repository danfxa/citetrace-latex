import { NextRequest, NextResponse } from "next/server";
import { mkdir, readdir, writeFile } from "fs/promises";
import path from "path";

const WORKSPACE_STORAGE = path.join(process.cwd(), ".workspace_files");

export async function GET() {
  await mkdir(WORKSPACE_STORAGE, { recursive: true });
  const entries = await readdir(WORKSPACE_STORAGE);
  return NextResponse.json({ files: entries });
}

export async function POST(req: NextRequest) {
  await mkdir(WORKSPACE_STORAGE, { recursive: true });
  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Missing uploaded file." },
      { status: 400 }
    );
  }

  const safeName = path.basename(file.name);
  const bytes = Buffer.from(await file.arrayBuffer());
  await writeFile(path.join(WORKSPACE_STORAGE, safeName), bytes);

  return NextResponse.json({ saved: safeName, size: bytes.length });
}

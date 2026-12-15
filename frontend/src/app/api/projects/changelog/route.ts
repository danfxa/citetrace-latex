import { NextRequest, NextResponse } from "next/server";
import {
  appendChangeLog,
  isSupabaseEnabled,
  listChangeLogs,
} from "@/lib/collaborationStore";
import { ChangeLogAction } from "@/types/project";

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
    const limit = Math.min(
      200,
      Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? 100))
    );

    if (!projectId) {
      return NextResponse.json(
        { error: "Parameter projectId wajib diisi." },
        { status: 400 }
      );
    }

    const logs = await listChangeLogs(projectId, limit);
    return NextResponse.json({
      projectId,
      storageMode: isSupabaseEnabled() ? "supabase" : "local",
      logs,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal memuat log perubahan.",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      projectId?: string;
      fileId?: string;
      fileName?: string;
      actorId?: string;
      actorName?: string;
      action?: ChangeLogAction;
      summary?: string;
      prevContent?: string;
      nextContent?: string;
      saveSnapshot?: boolean;
    };

    if (!body.projectId?.trim() || !body.action || !body.summary?.trim()) {
      return NextResponse.json(
        { error: "projectId, action, dan summary wajib diisi." },
        { status: 400 }
      );
    }

    const actorName = body.actorName?.trim() || "Penulis";
    const actorId =
      body.actorId?.trim() || actorName.toLowerCase().replace(/\s+/g, "-");

    const log = await appendChangeLog({
      projectId: body.projectId.trim(),
      fileId: body.fileId,
      fileName: body.fileName,
      actorId,
      actorName,
      action: body.action,
      summary: body.summary.trim(),
      prevContent: body.prevContent,
      nextContent: body.nextContent,
      saveSnapshot: body.saveSnapshot !== false,
    });

    return NextResponse.json({ ok: true, log });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal mencatat log perubahan.",
      },
      { status: 500 }
    );
  }
}

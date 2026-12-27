import { NextRequest, NextResponse } from "next/server";
import { getSessionUserFromRequest } from "@/lib/authStore";
import {
  appendChangeLog,
  redeemInviteToken,
} from "@/lib/collaborationStore";

export async function POST(req: NextRequest) {
  try {
    const sessionUser = getSessionUserFromRequest(req);
    const body = (await req.json()) as {
      token?: string;
      displayName?: string;
      email?: string;
      clientUserId?: string;
    };

    const clientUserId =
      sessionUser?.id ||
      body.clientUserId?.trim() ||
      req.headers.get("x-citetrace-user-id")?.trim() ||
      undefined;

    if (!body.token?.trim()) {
      return NextResponse.json(
        { error: "Kode token wajib diisi (contoh: CT-8F4K-92XA)." },
        { status: 400 }
      );
    }

    const displayName = body.displayName?.trim() || sessionUser?.name;
    if (!displayName) {
      return NextResponse.json(
        { error: "Nama tampilan kolaborator wajib diisi." },
        { status: 400 }
      );
    }

    const result = await redeemInviteToken({
      token: body.token,
      displayName,
      email: body.email || sessionUser?.email,
      clientUserId,
    });

    // Catat otomatis ke Log Perubahan proyek
    await appendChangeLog({
      projectId: result.projectId,
      actorId: result.member.id,
      actorName: displayName,
      action: "join_collaborator",
      summary: `${displayName} bergabung sebagai ${
        result.role === "supervisor"
          ? "Supervisor (Review PDF)"
          : result.role === "editor"
          ? "Editor"
          : "Viewer"
      } menggunakan kode token ${body.token.trim().toUpperCase()}`,
    }).catch(() => {});

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal bergabung dengan kode token.",
      },
      { status: 400 }
    );
  }
}

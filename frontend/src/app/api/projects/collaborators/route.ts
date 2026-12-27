import { NextRequest, NextResponse } from "next/server";
import {
  appendChangeLog,
  createInviteToken,
  isSupabaseEnabled,
  listProjectMembers,
  listProjectTokens,
  removeProjectMember,
  revokeInviteToken,
  updateMemberRole,
} from "@/lib/collaborationStore";
import { CollaboratorRole } from "@/types/project";

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
    if (!projectId) {
      return NextResponse.json(
        { error: "Parameter projectId wajib diisi." },
        { status: 400 }
      );
    }

    const [members, tokens] = await Promise.all([
      listProjectMembers(projectId),
      listProjectTokens(projectId),
    ]);

    return NextResponse.json({
      projectId,
      storageMode: isSupabaseEnabled() ? "supabase" : "local",
      members,
      tokens,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal memuat daftar kolaborator.",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: "generate-token" | "update-role";
      projectId?: string;
      projectName?: string;
      role?: CollaboratorRole;
      createdByName?: string;
      expiresInHours?: number;
      maxUses?: number;
      memberId?: string;
    };

    if (body.action === "update-role" && body.memberId && body.role) {
      await updateMemberRole(body.memberId, body.role);
      return NextResponse.json({ ok: true });
    }

    if (!body.projectId?.trim()) {
      return NextResponse.json(
        { error: "projectId wajib diisi." },
        { status: 400 }
      );
    }

    const role: "editor" | "viewer" | "supervisor" =
      body.role === "supervisor"
        ? "supervisor"
        : body.role === "viewer"
        ? "viewer"
        : "editor";
    const createdByName = body.createdByName?.trim() || "Pemilik Proyek";
    const expiresInHours = Math.min(
      24 * 30,
      Math.max(1, Number(body.expiresInHours ?? 24 * 7))
    );
    const maxUses = Math.min(200, Math.max(1, Number(body.maxUses ?? 10)));

    const token = await createInviteToken({
      projectId: body.projectId.trim(),
      projectName: body.projectName,
      role,
      createdByName,
      expiresInHours,
      maxUses,
    });

    return NextResponse.json({ ok: true, token });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal membuat token kolaborator.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const tokenId = req.nextUrl.searchParams.get("tokenId")?.trim();
    const memberId = req.nextUrl.searchParams.get("memberId")?.trim();
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
    const actorName =
      req.nextUrl.searchParams.get("actorName")?.trim() || "Pemilik Proyek";

    if (tokenId) {
      await revokeInviteToken(tokenId);
      if (projectId) {
        await appendChangeLog({
          projectId,
          actorId: actorName.toLowerCase().replace(/\s+/g, "-"),
          actorName,
          action: "revoke_token",
          summary: "Mencabut sebuah kode token undangan kolaborator",
        }).catch(() => {});
      }
      return NextResponse.json({ ok: true });
    }

    if (memberId) {
      await removeProjectMember(memberId);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json(
      { error: "Sertakan tokenId atau memberId untuk dihapus/dicabut." },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal mencabut token atau menghapus kolaborator.",
      },
      { status: 500 }
    );
  }
}

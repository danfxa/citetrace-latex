import { NextRequest, NextResponse } from "next/server";
import { getSessionUserFromRequest } from "@/lib/authStore";
import {
  createProjectAnnotation,
  deleteProjectAnnotation,
  getUserRoleForProject,
  listProjectAnnotations,
  updateProjectAnnotation,
} from "@/lib/collaborationStore";
import { AnnotationKind, NormalizedRect } from "@/types/project";

function extractUserId(req: NextRequest): string | null {
  const session = getSessionUserFromRequest(req);
  if (session?.id) return session.id;
  const raw =
    req.headers.get("x-citetrace-user-id")?.trim() ||
    req.nextUrl.searchParams.get("userId")?.trim() ||
    "";
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned.length >= 6 ? cleaned : null;
}

export async function GET(req: NextRequest) {
  const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
  if (!projectId) {
    return NextResponse.json(
      { error: "Parameter projectId wajib diisi." },
      { status: 400 }
    );
  }

  try {
    const annotations = await listProjectAnnotations(projectId);
    return NextResponse.json({ ok: true, annotations });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal memuat catatan feedback supervisor.",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = getSessionUserFromRequest(req);
    const clientUserId = extractUserId(req);
    const body = (await req.json()) as {
      projectId?: string;
      pageNumber?: number;
      kind?: AnnotationKind;
      selectedText?: string;
      comment?: string;
      authorName?: string;
      lineBoxes?: NormalizedRect[];
    };

    if (!body.projectId?.trim()) {
      return NextResponse.json(
        { error: "projectId wajib diisi." },
        { status: 400 }
      );
    }
    if (!body.selectedText?.trim()) {
      return NextResponse.json(
        { error: "Pilih kalimat pada PDF terlebih dahulu." },
        { status: 400 }
      );
    }
    if (!body.comment?.trim()) {
      return NextResponse.json(
        { error: "Keterangan/komentar feedback wajib diisi." },
        { status: 400 }
      );
    }

    const role = await getUserRoleForProject(body.projectId, clientUserId);
    const authorName =
      session?.name || body.authorName?.trim() || "Supervisor";
    const authorId = clientUserId || `anon_${Date.now()}`;

    const annotation = await createProjectAnnotation({
      projectId: body.projectId,
      pageNumber: Number(body.pageNumber ?? 1),
      kind: body.kind === "strikethrough" ? "strikethrough" : "highlight",
      selectedText: body.selectedText,
      comment: body.comment,
      authorId,
      authorName,
      authorRole: role,
      lineBoxes: Array.isArray(body.lineBoxes) ? body.lineBoxes : [],
    });

    return NextResponse.json({ ok: true, annotation });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal menyimpan anotasi feedback.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = getSessionUserFromRequest(req);
    const clientUserId = extractUserId(req);
    const body = (await req.json()) as {
      projectId?: string;
      annotationId?: string;
      resolved?: boolean;
      comment?: string;
      replyText?: string;
      authorName?: string;
    };

    if (!body.projectId?.trim() || !body.annotationId?.trim()) {
      return NextResponse.json(
        { error: "projectId dan annotationId wajib diisi." },
        { status: 400 }
      );
    }

    const role = await getUserRoleForProject(body.projectId, clientUserId);
    const authorName =
      session?.name || body.authorName?.trim() || "Pengguna";

    const updated = await updateProjectAnnotation({
      projectId: body.projectId,
      annotationId: body.annotationId,
      resolved: body.resolved,
      comment: body.comment,
      reply: body.replyText?.trim()
        ? {
            authorName,
            authorRole: role,
            text: body.replyText.trim(),
          }
        : undefined,
    });

    if (!updated) {
      return NextResponse.json(
        { error: "Anotasi tidak ditemukan." },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, annotation: updated });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal memperbarui anotasi feedback.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
  const annotationId = req.nextUrl.searchParams.get("annotationId")?.trim();

  if (!projectId || !annotationId) {
    return NextResponse.json(
      { error: "projectId dan annotationId wajib diisi." },
      { status: 400 }
    );
  }

  try {
    const deleted = await deleteProjectAnnotation(projectId, annotationId);
    return NextResponse.json({ ok: true, deleted });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal menghapus anotasi.",
      },
      { status: 500 }
    );
  }
}

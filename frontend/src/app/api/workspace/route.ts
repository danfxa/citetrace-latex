import { NextRequest, NextResponse } from "next/server";
import { mkdir, readFile, rm, writeFile } from "fs/promises";
import path from "path";
import {
  ensureProjectOwnerMembership,
  getAuthorizedProjectIdsForUser,
  isSupabaseEnabled,
  supabaseFetch,
} from "@/lib/collaborationStore";
import {
  FileKind,
  PersistedWorkspaceState,
  ProjectFile,
  ProjectSummary,
} from "@/types/project";

const DATA_DIR = path.join(process.cwd(), ".workspace_data");
const PDF_DIR = path.join(DATA_DIR, "pdfs");
const PROJECTS_DIR = path.join(DATA_DIR, "projects");
const INDEX_FILE = path.join(DATA_DIR, "projects_index.json");
const LEGACY_DEFAULT_STATE_FILE = path.join(DATA_DIR, "workspace.json");

interface ProjectsIndex {
  activeProjectId: string;
  projects: ProjectSummary[];
}

function sanitizeProjectId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned || "default";
}

function getStateFilePath(projectId: string): string {
  const safeId = sanitizeProjectId(projectId);
  if (safeId === "default") {
    return LEGACY_DEFAULT_STATE_FILE;
  }
  return path.join(PROJECTS_DIR, safeId, "workspace.json");
}

// ============================================================================
// Supabase Cloud Persistence Helpers (uses existing `projects` & `project_files`)
// ============================================================================

function extractClientUserId(req: NextRequest): string | null {
  const raw =
    req.headers.get("x-citetrace-user-id")?.trim() ||
    req.nextUrl.searchParams.get("userId")?.trim() ||
    "";
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned.length >= 6 ? cleaned : null;
}

async function listSupabaseProjects(
  clientUserId: string | null
): Promise<{ projects: ProjectSummary[]; authorizedIds: Set<string> }> {
  // Strict per-user isolation: without a userId, never expose any projects
  if (!clientUserId) {
    return { projects: [], authorizedIds: new Set() };
  }

  const authorizedIds = await getAuthorizedProjectIdsForUser(clientUserId);
  if (authorizedIds.size === 0) {
    return { projects: [], authorizedIds };
  }

  const idList = Array.from(authorizedIds)
    .map((id) => `"${id.replace(/"/g, "")}"`)
    .join(",");

  const [rows, fileRows] = await Promise.all([
    supabaseFetch("projects", {
      query: `id=in.(${encodeURIComponent(idList)})&select=id,name,updated_at,main_document_file_id&order=updated_at.desc&limit=100`,
    }) as Promise<Array<Record<string, unknown>>>,
    supabaseFetch("project_files", {
      query: `project_id=in.(${encodeURIComponent(idList)})&select=project_id,kind&limit=2000`,
    }) as Promise<Array<Record<string, unknown>>>,
  ]);

  const counts = new Map<string, { latex: number; pdf: number }>();
  for (const f of fileRows ?? []) {
    const pid = String(f.project_id);
    const entry = counts.get(pid) ?? { latex: 0, pdf: 0 };
    if (String(f.kind) === "pdf") entry.pdf++;
    else entry.latex++;
    counts.set(pid, entry);
  }

  const projects = (rows ?? []).map((r) => {
    const id = String(r.id);
    const c = counts.get(id) ?? { latex: 0, pdf: 0 };
    return {
      id,
      name: String(r.name || "Proyek Utama"),
      updatedAt: String(r.updated_at || new Date().toISOString()),
      latexCount: c.latex,
      pdfCount: c.pdf,
      projectFolderPath: null,
      pdfFolderPath: null,
    };
  });

  return { projects, authorizedIds };
}

async function loadSupabaseProjectState(
  projectId: string
): Promise<{ projectName: string; state: PersistedWorkspaceState } | null> {
  const projRows = (await supabaseFetch("projects", {
    query: `id=eq.${encodeURIComponent(projectId)}&limit=1`,
  })) as Array<Record<string, unknown>>;

  const proj = projRows?.[0];
  if (!proj) return null;

  const fileRows = (await supabaseFetch("project_files", {
    query: `project_id=eq.${encodeURIComponent(projectId)}&order=updated_at.asc`,
  })) as Array<Record<string, unknown>>;

  const latexFiles: Array<Omit<ProjectFile, "rawFile">> = [];
  const referencePdfs: Array<Omit<ProjectFile, "rawFile">> = [];
  const latexFoldersSet = new Set<string>();
  const pdfFoldersSet = new Set<string>();

  for (const row of fileRows ?? []) {
    const kind = (String(row.kind) as FileKind) || "tex";
    const folder = row.folder ? String(row.folder) : undefined;
    const id = String(row.id);
    const name = String(row.name);
    const sizeBytes = Number(row.size_bytes ?? 0);

    if (kind === "pdf") {
      if (folder) pdfFoldersSet.add(folder);
      referencePdfs.push({
        id,
        name,
        kind: "pdf",
        folder,
        citationKey: row.citation_key ? String(row.citation_key) : undefined,
        sizeBytes,
        pdfUrl: row.storage_key ? String(row.storage_key) : undefined,
      });
    } else {
      if (folder) latexFoldersSet.add(folder);
      latexFiles.push({
        id,
        name,
        kind,
        folder,
        content: row.content !== null && row.content !== undefined ? String(row.content) : "",
        assetUrl:
          (kind === "image" || kind === "asset-pdf") && row.storage_key
            ? String(row.storage_key)
            : undefined,
        sizeBytes,
      });
    }
  }

  const mainDocId = proj.main_document_file_id
    ? String(proj.main_document_file_id)
    : latexFiles.find((f) => f.name.toLowerCase() === "main.tex")?.id ??
      latexFiles.find((f) => f.kind === "tex")?.id ??
      latexFiles[0]?.id ??
      "file-main-tex";

  const openTabIds = latexFiles
    .filter((f) => f.kind === "tex" || f.kind === "bib")
    .slice(0, 5)
    .map((f) => f.id);

  const projectName = String(proj.name || "Proyek Utama");

  return {
    projectName,
    state: {
      projectId,
      projectName,
      projectFolderPath: null,
      pdfFolderPath: null,
      latexFiles,
      latexFolders: Array.from(latexFoldersSet).sort(),
      referencePdfs,
      pdfFolders: Array.from(pdfFoldersSet).sort(),
      openTabIds: openTabIds.length > 0 ? openTabIds : [mainDocId],
      activeEditorFileId: mainDocId,
      lastActiveTexId: mainDocId,
      mainDocumentFileId: mainDocId,
      selectedPdfId: referencePdfs[0]?.id ?? null,
      theme: "warm-light",
      paneOrder: ["sidebar", "editor", "viewer"],
      paneWidths: { sidebar: 21, editor: 41, viewer: 38 },
      splitRatio: 50,
    },
  };
}

async function saveSupabaseProjectState(
  projectId: string,
  projectName: string,
  body: PersistedWorkspaceState
): Promise<void> {
  const nowIso = new Date().toISOString();

  // 1. Upsert project metadata
  await supabaseFetch("projects", {
    method: "POST",
    prefer: "resolution=merge-duplicates",
    body: {
      id: projectId,
      name: projectName,
      main_document_file_id: body.mainDocumentFileId ?? null,
      updated_at: nowIso,
    },
  });

  // 2. Build rows for `project_files` (namespace file id with projectId to avoid PK collisions across projects)
  const allRows: Array<Record<string, unknown>> = [];
  const keepIds = new Set<string>();

  for (const f of body.latexFiles ?? []) {
    // Prefix id with projectId only if it's a generic default id so different projects don't collide
    const dbFileId = f.id.includes("__") ? f.id : `${projectId}__${f.id}`;
    keepIds.add(dbFileId);
    allRows.push({
      id: dbFileId,
      project_id: projectId,
      name: f.name,
      kind: f.kind,
      folder: f.folder ?? null,
      content: typeof f.content === "string" ? f.content : null,
      storage_key: f.assetUrl && !f.assetUrl.startsWith("blob:") ? f.assetUrl : null,
      citation_key: null,
      size_bytes: f.sizeBytes ?? (f.content ? Buffer.byteLength(f.content, "utf-8") : 0),
      updated_at: nowIso,
    });
  }

  for (const p of body.referencePdfs ?? []) {
    const dbFileId = p.id.includes("__") ? p.id : `${projectId}__${p.id}`;
    keepIds.add(dbFileId);
    allRows.push({
      id: dbFileId,
      project_id: projectId,
      name: p.name,
      kind: "pdf",
      folder: p.folder ?? null,
      content: null,
      storage_key: p.pdfUrl && !p.pdfUrl.startsWith("blob:") ? p.pdfUrl : null,
      citation_key: p.citationKey ?? null,
      size_bytes: p.sizeBytes ?? 0,
      updated_at: nowIso,
    });
  }

  // Upsert all current files in one batch request
  if (allRows.length > 0) {
    await supabaseFetch("project_files", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: allRows,
    });
  }

  // Delete any files that were removed from this project
  const existingRows = (await supabaseFetch("project_files", {
    query: `project_id=eq.${encodeURIComponent(projectId)}&select=id`,
  })) as Array<{ id: string }>;

  const staleIds = (existingRows ?? [])
    .map((r) => r.id)
    .filter((id) => !keepIds.has(id));

  if (staleIds.length > 0) {
    await Promise.all(
      staleIds.map((id) =>
        supabaseFetch("project_files", {
          method: "DELETE",
          query: `id=eq.${encodeURIComponent(id)}`,
        }).catch(() => {})
      )
    );
  }
}

// ============================================================================
// Local Disk Fallback Helpers (for localhost development without Supabase)
// ============================================================================

async function loadProjectsIndex(): Promise<ProjectsIndex> {
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(PROJECTS_DIR, { recursive: true });

  try {
    const raw = await readFile(INDEX_FILE, "utf-8");
    const parsed = JSON.parse(raw) as ProjectsIndex;
    if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
      return parsed;
    }
  } catch {
    // Initialize index from existing default workspace if present
  }

  let latexCount = 2;
  let pdfCount = 0;
  let name = "Proyek Utama";

  try {
    const rawDefault = await readFile(LEGACY_DEFAULT_STATE_FILE, "utf-8");
    const st = JSON.parse(rawDefault) as PersistedWorkspaceState;
    latexCount = st.latexFiles?.length ?? 0;
    pdfCount = st.referencePdfs?.length ?? 0;
    if (st.projectName) name = st.projectName;
  } catch {
    // No legacy workspace yet
  }

  const initial: ProjectsIndex = {
    activeProjectId: "default",
    projects: [
      {
        id: "default",
        name,
        updatedAt: new Date().toISOString(),
        latexCount,
        pdfCount,
      },
    ],
  };
  await writeFile(INDEX_FILE, JSON.stringify(initial, null, 2), "utf-8");
  return initial;
}

async function saveProjectsIndex(index: ProjectsIndex): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(INDEX_FILE, JSON.stringify(index, null, 2), "utf-8");
}

// ============================================================================
// Route Handlers
// ============================================================================

export async function GET(req: NextRequest) {
  const requestedId = req.nextUrl.searchParams.get("projectId");
  const clientUserId = extractClientUserId(req);

  // 1. Cloud Mode: Supabase PostgreSQL (strictly isolated per user)
  if (isSupabaseEnabled()) {
    try {
      const { projects, authorizedIds } = await listSupabaseProjects(clientUserId);
      const personalDefaultId = clientUserId
        ? `proj_${clientUserId}_main`
        : "default";

      let targetId = personalDefaultId;
      if (requestedId) {
        const cleanReq = sanitizeProjectId(requestedId);
        // Only allow opening requestedId if user owns it or joined via collaborator token
        if (authorizedIds.has(cleanReq)) {
          targetId = cleanReq;
        } else if (projects[0]?.id) {
          targetId = projects[0].id;
        }
      } else if (projects[0]?.id) {
        targetId = projects[0].id;
      }

      const loaded = authorizedIds.has(targetId)
        ? await loadSupabaseProjectState(targetId)
        : null;

      if (loaded && loaded.state.latexFiles.length > 0) {
        return NextResponse.json({
          initialized: true,
          storageMode: "supabase",
          projectId: targetId,
          projectName: loaded.projectName,
          projects,
          state: loaded.state,
        });
      }

      return NextResponse.json({
        initialized: false,
        storageMode: "supabase",
        projectId: targetId,
        projectName:
          loaded?.projectName ??
          projects.find((p) => p.id === targetId)?.name ??
          "Proyek Utama",
        projects,
        state: null,
      });
    } catch (err) {
      return NextResponse.json(
        {
          initialized: false,
          error:
            err instanceof Error
              ? err.message
              : "Gagal memuat proyek dari Supabase.",
        },
        { status: 500 }
      );
    }
  }

  // 2. Local Mode: .workspace_data/
  await mkdir(PDF_DIR, { recursive: true });
  const index = await loadProjectsIndex();

  const targetId = sanitizeProjectId(
    requestedId || index.activeProjectId || "default"
  );

  if (requestedId && index.activeProjectId !== targetId) {
    index.activeProjectId = targetId;
    await saveProjectsIndex(index);
  }

  const stateFile = getStateFilePath(targetId);
  const projectMeta = index.projects.find((p) => p.id === targetId);

  try {
    const raw = await readFile(stateFile, "utf-8");
    const state = JSON.parse(raw) as PersistedWorkspaceState;

    const syncedPdfs = (state.referencePdfs ?? []).map((p) => ({
      ...p,
      localPath: p.localPath,
      pdfUrl: p.localPath
        ? `/api/workspace/local-pdf?path=${encodeURIComponent(p.localPath)}`
        : `/api/workspace/pdf/${encodeURIComponent(p.name)}`,
    }));

    return NextResponse.json({
      initialized: true,
      storageMode: "local",
      projectId: targetId,
      projectName: projectMeta?.name ?? state.projectName ?? "Proyek Utama",
      projects: index.projects,
      state: {
        ...state,
        projectId: targetId,
        projectName: projectMeta?.name ?? state.projectName ?? "Proyek Utama",
        projectFolderPath: state.projectFolderPath ?? null,
        pdfFolderPath: state.pdfFolderPath ?? null,
        referencePdfs: syncedPdfs,
      },
    });
  } catch {
    return NextResponse.json({
      initialized: false,
      storageMode: "local",
      projectId: targetId,
      projectName: projectMeta?.name ?? "Proyek Baru",
      projects: index.projects,
      state: null,
    });
  }
}

export async function POST(req: NextRequest) {
  const clientUserId = extractClientUserId(req);
  const body = (await req.json()) as PersistedWorkspaceState & {
    action?: "create" | "rename" | "delete";
    targetProjectId?: string;
    newName?: string;
    ownerName?: string;
  };

  // 1. Cloud Mode: Supabase PostgreSQL (strictly isolated per user)
  if (isSupabaseEnabled()) {
    try {
      if (body.action === "rename" && body.targetProjectId && body.newName) {
        const safeId = sanitizeProjectId(body.targetProjectId);
        const authorizedIds = clientUserId
          ? await getAuthorizedProjectIdsForUser(clientUserId)
          : new Set<string>();
        if (!authorizedIds.has(safeId)) {
          return NextResponse.json(
            { error: "Anda tidak memiliki izin mengubah proyek ini." },
            { status: 403 }
          );
        }
        await supabaseFetch("projects", {
          method: "PATCH",
          query: `id=eq.${encodeURIComponent(safeId)}`,
          body: {
            name: body.newName.trim(),
            updated_at: new Date().toISOString(),
          },
        });
        const { projects } = await listSupabaseProjects(clientUserId);
        return NextResponse.json({ ok: true, projects });
      }

      if (body.action === "delete" && body.targetProjectId) {
        const safeId = sanitizeProjectId(body.targetProjectId);
        const authorizedIds = clientUserId
          ? await getAuthorizedProjectIdsForUser(clientUserId)
          : new Set<string>();
        if (!authorizedIds.has(safeId)) {
          return NextResponse.json(
            { error: "Anda tidak memiliki izin menghapus proyek ini." },
            { status: 403 }
          );
        }
        await supabaseFetch("projects", {
          method: "DELETE",
          query: `id=eq.${encodeURIComponent(safeId)}`,
        });
        const { projects } = await listSupabaseProjects(clientUserId);
        return NextResponse.json({
          ok: true,
          activeProjectId:
            projects[0]?.id ??
            (clientUserId ? `proj_${clientUserId}_main` : "default"),
          projects,
        });
      }

      const defaultPersonalId = clientUserId
        ? `proj_${clientUserId}_main`
        : "default";
      // Never write to shared global "default" when a clientUserId is present
      const rawProjectId =
        body.projectId && body.projectId !== "default"
          ? body.projectId
          : defaultPersonalId;
      const targetId = sanitizeProjectId(rawProjectId);
      const projectName = body.projectName?.trim() || "Proyek Utama";

      await saveSupabaseProjectState(targetId, projectName, body);
      if (clientUserId) {
        await ensureProjectOwnerMembership(
          targetId,
          clientUserId,
          body.ownerName
        );
      }

      const { projects } = await listSupabaseProjects(clientUserId);

      return NextResponse.json({
        ok: true,
        storageMode: "supabase",
        projectId: targetId,
        projects,
      });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Gagal menyimpan proyek ke Supabase.",
        },
        { status: 500 }
      );
    }
  }

  // 2. Local Mode: .workspace_data/
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(PROJECTS_DIR, { recursive: true });

  const index = await loadProjectsIndex();

  if (body.action === "rename" && body.targetProjectId && body.newName) {
    const safeId = sanitizeProjectId(body.targetProjectId);
    const cleanedName = body.newName.trim();
    index.projects = index.projects.map((p) =>
      p.id === safeId
        ? { ...p, name: cleanedName, updatedAt: new Date().toISOString() }
        : p
    );
    await saveProjectsIndex(index);
    return NextResponse.json({ ok: true, projects: index.projects });
  }

  if (body.action === "delete" && body.targetProjectId) {
    const safeId = sanitizeProjectId(body.targetProjectId);
    if (index.projects.length <= 1) {
      return NextResponse.json(
        { error: "Tidak dapat menghapus satu-satunya proyek yang tersisa." },
        { status: 400 }
      );
    }
    index.projects = index.projects.filter((p) => p.id !== safeId);
    if (safeId !== "default") {
      await rm(path.join(PROJECTS_DIR, safeId), {
        recursive: true,
        force: true,
      }).catch(() => {});
    } else {
      await rm(LEGACY_DEFAULT_STATE_FILE, { force: true }).catch(() => {});
    }
    if (index.activeProjectId === safeId) {
      index.activeProjectId = index.projects[0].id;
    }
    await saveProjectsIndex(index);
    return NextResponse.json({
      ok: true,
      activeProjectId: index.activeProjectId,
      projects: index.projects,
    });
  }

  const targetId = sanitizeProjectId(
    body.projectId || index.activeProjectId || "default"
  );
  const stateFile = getStateFilePath(targetId);
  await mkdir(path.dirname(stateFile), { recursive: true });

  const projectName =
    body.projectName?.trim() ||
    index.projects.find((p) => p.id === targetId)?.name ||
    "Proyek Baru";

  const sanitizedState: PersistedWorkspaceState = {
    ...body,
    projectId: targetId,
    projectName,
    referencePdfs: (body.referencePdfs ?? []).map((pdf) => ({
      id: pdf.id,
      name: pdf.name,
      kind: "pdf",
      folder: pdf.folder,
      citationKey: pdf.citationKey,
      autoMatched: pdf.autoMatched,
      sizeBytes: pdf.sizeBytes,
      localPath: pdf.localPath,
      pdfUrl: pdf.localPath
        ? `/api/workspace/local-pdf?path=${encodeURIComponent(pdf.localPath)}`
        : `/api/workspace/pdf/${encodeURIComponent(pdf.name)}`,
    })),
  };

  await writeFile(stateFile, JSON.stringify(sanitizedState), "utf-8");

  const summary: ProjectSummary = {
    id: targetId,
    name: projectName,
    updatedAt: new Date().toISOString(),
    latexCount: sanitizedState.latexFiles?.length ?? 0,
    pdfCount: sanitizedState.referencePdfs?.length ?? 0,
    projectFolderPath: sanitizedState.projectFolderPath ?? null,
    pdfFolderPath: sanitizedState.pdfFolderPath ?? null,
  };

  const existingIdx = index.projects.findIndex((p) => p.id === targetId);
  if (existingIdx >= 0) {
    index.projects[existingIdx] = summary;
  } else {
    index.projects.unshift(summary);
  }
  index.activeProjectId = targetId;
  await saveProjectsIndex(index);

  return NextResponse.json({
    ok: true,
    storageMode: "local",
    projectId: targetId,
    projects: index.projects,
  });
}

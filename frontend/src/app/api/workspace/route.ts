import { NextRequest, NextResponse } from "next/server";
import { mkdir, readFile, rm, writeFile } from "fs/promises";
import path from "path";
import { getSessionUserFromRequest } from "@/lib/authStore";
import {
  ANNOTATIONS_FILE_NAME,
  ANNOTATIONS_SYSTEM_FOLDER,
  ensureProjectOwnerMembership,
  getAnnotationsRowId,
  getAuthorizedProjectIdsForUser,
  getUserRoleForProject,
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
  const sessionUser = getSessionUserFromRequest(req);
  if (sessionUser?.id) return sessionUser.id;

  const raw =
    req.headers.get("x-citetrace-user-id")?.trim() ||
    req.nextUrl.searchParams.get("userId")?.trim() ||
    "";
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned.length >= 6 ? cleaned : null;
}

async function listSupabaseProjects(
  clientUserId: string | null,
  currentUserName?: string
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

  const [rows, fileRows, memberRows, logRows] = await Promise.all([
    supabaseFetch("projects", {
      query: `id=in.(${encodeURIComponent(idList)})&select=id,name,owner_id,owner_name,updated_at,main_document_file_id&order=updated_at.desc&limit=150`,
    }) as Promise<Array<Record<string, unknown>>>,
    supabaseFetch("project_files", {
      query: `project_id=in.(${encodeURIComponent(idList)})&select=project_id,kind,folder,name&limit=2500`,
    }) as Promise<Array<Record<string, unknown>>>,
    supabaseFetch("project_members", {
      query: `project_id=in.(${encodeURIComponent(idList)})&select=project_id,role,joined_via_token,user_id&limit=1000`,
    }).catch(() => []) as Promise<Array<Record<string, unknown>>>,
    supabaseFetch("project_change_logs", {
      query: `project_id=in.(${encodeURIComponent(idList)})&select=project_id,actor_name,created_at&order=created_at.desc&limit=300`,
    }).catch(() => []) as Promise<Array<Record<string, unknown>>>,
  ]);

  const counts = new Map<string, { latex: number; pdf: number }>();
  for (const f of fileRows ?? []) {
    if (
      String(f.folder ?? "") === ANNOTATIONS_SYSTEM_FOLDER ||
      String(f.name ?? "") === ANNOTATIONS_FILE_NAME
    ) {
      continue;
    }
    const pid = String(f.project_id);
    const entry = counts.get(pid) ?? { latex: 0, pdf: 0 };
    if (String(f.kind) === "pdf") entry.pdf++;
    else entry.latex++;
    counts.set(pid, entry);
  }

  const ownedProjectIds = new Set<string>();
  const marker = `uid:${clientUserId}`;
  for (const m of memberRows ?? []) {
    const pid = String(m.project_id);
    const role = String(m.role ?? "");
    const tok = String(m.joined_via_token ?? "");
    const uid = String(m.user_id ?? "");
    if (role === "owner" && (uid === clientUserId || tok.includes(marker))) {
      ownedProjectIds.add(pid);
    }
  }

  const lastActorByProject = new Map<string, string>();
  for (const l of logRows ?? []) {
    const pid = String(l.project_id);
    if (!lastActorByProject.has(pid) && l.actor_name) {
      lastActorByProject.set(pid, String(l.actor_name));
    }
  }

  const projects = (rows ?? []).map((r) => {
    const id = String(r.id);
    const c = counts.get(id) ?? { latex: 0, pdf: 0 };
    const isOwner =
      String(r.owner_id ?? "") === clientUserId ||
      id.startsWith(`proj_${clientUserId}_`) ||
      ownedProjectIds.has(id);
    const rawOwnerName = String(r.owner_name || "Pemilik Proyek");
    const lastActor = lastActorByProject.get(id);
    const lastModifiedBy =
      lastActor && currentUserName && lastActor.toLowerCase() === currentUserName.toLowerCase()
        ? "You"
        : lastActor || (isOwner ? "You" : rawOwnerName);

    return {
      id,
      name: String(r.name || "Proyek Utama"),
      updatedAt: String(r.updated_at || new Date().toISOString()),
      latexCount: c.latex,
      pdfCount: c.pdf,
      projectFolderPath: null,
      pdfFolderPath: null,
      ownerName: isOwner ? "You" : rawOwnerName,
      isOwner,
      lastModifiedBy,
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
    const folder = row.folder ? String(row.folder) : undefined;
    const name = String(row.name);
    if (
      folder === ANNOTATIONS_SYSTEM_FOLDER ||
      name === ANNOTATIONS_FILE_NAME
    ) {
      continue;
    }
    const kind = (String(row.kind) as FileKind) || "tex";
    const id = String(row.id);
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

  const rawMainDocId = proj.main_document_file_id
    ? String(proj.main_document_file_id)
    : null;
  const matchedMainDoc = rawMainDocId
    ? latexFiles.find(
        (f) =>
          f.id === rawMainDocId ||
          f.id === `${projectId}__${rawMainDocId}` ||
          f.id.endsWith(`__${rawMainDocId}`)
      )
    : undefined;

  const mainDocId =
    matchedMainDoc?.id ??
    latexFiles.find(
      (f) => f.kind === "tex" && f.content && /\\documentclass\b/.test(f.content)
    )?.id ??
    latexFiles.find((f) => f.name.toLowerCase() === "main.tex")?.id ??
    latexFiles.find((f) => f.kind === "tex")?.id ??
    latexFiles[0]?.id ??
    "file-main-tex";

  const openTabIds = latexFiles
    .filter((f) => f.kind === "tex" || f.kind === "bib")
    .slice(0, 6)
    .map((f) => f.id);
  if (mainDocId && latexFiles.some((f) => f.id === mainDocId) && !openTabIds.includes(mainDocId)) {
    openTabIds.unshift(mainDocId);
  }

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
  body: PersistedWorkspaceState,
  ownerInfo?: { userId?: string | null; ownerName?: string }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const isUuid = Boolean(
    ownerInfo?.userId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        ownerInfo.userId
      )
  );

  // 1. Upsert project metadata (namespace main_document_file_id consistently with project_files.id)
  const dbMainDocId = body.mainDocumentFileId
    ? body.mainDocumentFileId.includes("__")
      ? body.mainDocumentFileId
      : `${projectId}__${body.mainDocumentFileId}`
    : null;

  await supabaseFetch("projects", {
    method: "POST",
    prefer: "resolution=merge-duplicates",
    body: {
      id: projectId,
      name: projectName,
      ...(isUuid ? { owner_id: ownerInfo!.userId } : {}),
      ...(ownerInfo?.ownerName ? { owner_name: ownerInfo.ownerName } : {}),
      main_document_file_id: dbMainDocId,
      updated_at: nowIso,
    },
  });

  // 2. Build rows for `project_files` (namespace file id with projectId to avoid PK collisions across projects)
  const existingRows = (await supabaseFetch("project_files", {
    query: `project_id=eq.${encodeURIComponent(projectId)}&select=id,storage_key`,
  })) as Array<{ id: string; storage_key?: string | null }>;

  const existingStorageById = new Map<string, string | null>();
  for (const r of existingRows ?? []) {
    existingStorageById.set(r.id, r.storage_key ?? null);
  }

  const allRows: Array<Record<string, unknown>> = [];
  const keepIds = new Set<string>();

  for (const f of body.latexFiles ?? []) {
    // Prefix id with projectId only if it's a generic default id so different projects don't collide
    const dbFileId = f.id.includes("__") ? f.id : `${projectId}__${f.id}`;
    keepIds.add(dbFileId);
    const resolvedStorageKey =
      f.assetUrl === "__KEEP_EXISTING__"
        ? existingStorageById.get(dbFileId) ?? null
        : f.assetUrl && !f.assetUrl.startsWith("blob:")
        ? f.assetUrl
        : null;
    allRows.push({
      id: dbFileId,
      project_id: projectId,
      name: f.name,
      kind: f.kind,
      folder: f.folder ?? null,
      content: typeof f.content === "string" ? f.content : null,
      storage_key: resolvedStorageKey,
      citation_key: null,
      size_bytes: f.sizeBytes ?? (f.content ? Buffer.byteLength(f.content, "utf-8") : 0),
      updated_at: nowIso,
    });
  }

  for (const p of body.referencePdfs ?? []) {
    const dbFileId = p.id.includes("__") ? p.id : `${projectId}__${p.id}`;
    keepIds.add(dbFileId);
    const resolvedPdfKey =
      p.pdfUrl === "__KEEP_EXISTING__" || p.pdfUrl?.startsWith("blob:")
        ? existingStorageById.get(dbFileId) ?? null
        : p.pdfUrl
        ? p.pdfUrl
        : existingStorageById.get(dbFileId) ?? null;
    allRows.push({
      id: dbFileId,
      project_id: projectId,
      name: p.name,
      kind: "pdf",
      folder: p.folder ?? null,
      content: null,
      storage_key: resolvedPdfKey,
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

  // Delete any files that were removed from this project (never delete hidden system annotations)
  const annotationsRowId = getAnnotationsRowId(projectId);
  const staleIds = (existingRows ?? [])
    .map((r) => r.id)
    .filter((id) => !keepIds.has(id) && id !== annotationsRowId);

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

function getProjectsIndexFile(clientUserId: string | null): string {
  if (!clientUserId) return INDEX_FILE;
  const safeUid = sanitizeProjectId(clientUserId);
  return path.join(DATA_DIR, "users", safeUid, "projects_index.json");
}

async function loadProjectsIndex(
  clientUserId: string | null
): Promise<ProjectsIndex> {
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(PROJECTS_DIR, { recursive: true });

  const indexFile = getProjectsIndexFile(clientUserId);
  await mkdir(path.dirname(indexFile), { recursive: true });

  try {
    const raw = await readFile(indexFile, "utf-8");
    const parsed = JSON.parse(raw) as ProjectsIndex;
    if (Array.isArray(parsed.projects)) {
      return {
        activeProjectId: parsed.activeProjectId ?? parsed.projects[0]?.id ?? "",
        projects: parsed.projects.map((p) => ({
          ...p,
          ownerName: p.ownerName ?? "You",
          isOwner: p.isOwner ?? true,
          lastModifiedBy: p.lastModifiedBy ?? "You",
        })),
      };
    }
  } catch {
    // Initialize index below
  }

  // Per-user local workspace starts clean (strictly isolated per account)
  if (clientUserId) {
    const emptyIndex: ProjectsIndex = {
      activeProjectId: "",
      projects: [],
    };
    await writeFile(indexFile, JSON.stringify(emptyIndex, null, 2), "utf-8");
    return emptyIndex;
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
        ownerName: "You",
        isOwner: true,
        lastModifiedBy: "You",
      },
    ],
  };
  await writeFile(indexFile, JSON.stringify(initial, null, 2), "utf-8");
  return initial;
}

async function saveProjectsIndex(
  index: ProjectsIndex,
  clientUserId: string | null
): Promise<void> {
  const indexFile = getProjectsIndexFile(clientUserId);
  await mkdir(path.dirname(indexFile), { recursive: true });
  await writeFile(indexFile, JSON.stringify(index, null, 2), "utf-8");
}

// ============================================================================
// Route Handlers
// ============================================================================

export async function GET(req: NextRequest) {
  const requestedId = req.nextUrl.searchParams.get("projectId");
  const sessionUser = getSessionUserFromRequest(req);
  const clientUserId = extractClientUserId(req);

  // 1. Cloud Mode: Supabase PostgreSQL (strictly isolated per user)
  if (isSupabaseEnabled()) {
    try {
      const { projects, authorizedIds } = await listSupabaseProjects(
        clientUserId,
        sessionUser?.name
      );
      const personalDefaultId = clientUserId
        ? `proj_${clientUserId}_main`
        : "default";

      let targetId = personalDefaultId;
      let isExplicitlyAuthorized = false;
      if (requestedId) {
        const cleanReq = sanitizeProjectId(requestedId);
        // Allow opening requestedId if user owns it (via authorizedIds or personal prefix) or joined via token
        const ownsByPrefix = Boolean(
          clientUserId && cleanReq.startsWith(`proj_${clientUserId}_`)
        );
        if (authorizedIds.has(cleanReq) || ownsByPrefix) {
          targetId = cleanReq;
          isExplicitlyAuthorized = true;
        } else if (projects[0]?.id) {
          targetId = projects[0].id;
        }
      } else if (projects[0]?.id) {
        targetId = projects[0].id;
      }

      const loaded =
        authorizedIds.has(targetId) || isExplicitlyAuthorized
          ? await loadSupabaseProjectState(targetId)
          : null;
      const currentUserRole = await getUserRoleForProject(
        targetId,
        clientUserId
      );

      if (loaded && loaded.state.latexFiles.length > 0) {
        return NextResponse.json({
          initialized: true,
          storageMode: "supabase",
          projectId: targetId,
          projectName: loaded.projectName,
          currentUserRole,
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
        currentUserRole,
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

  // 2. Local Mode: .workspace_data/ (strictly isolated per logged-in user)
  await mkdir(PDF_DIR, { recursive: true });
  const index = await loadProjectsIndex(clientUserId);

  const personalDefaultId = clientUserId
    ? `proj_${sanitizeProjectId(clientUserId)}_main`
    : "default";

  // Check if requestedId belongs to this user's local index (or allow joining shared local projects)
  const targetId = sanitizeProjectId(
    requestedId || index.activeProjectId || personalDefaultId
  );

  if (
    requestedId &&
    index.activeProjectId !== targetId &&
    index.projects.some((p) => p.id === targetId)
  ) {
    index.activeProjectId = targetId;
    await saveProjectsIndex(index, clientUserId);
  }

  const stateFile = getStateFilePath(targetId);
  const projectMeta = index.projects.find((p) => p.id === targetId);

  if (clientUserId && !projectMeta && !requestedId) {
    return NextResponse.json({
      initialized: false,
      storageMode: "local",
      projectId: personalDefaultId,
      projectName: "Proyek Utama",
      projects: index.projects,
      state: null,
    });
  }

  const localUserRole = await getUserRoleForProject(targetId, clientUserId);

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
      currentUserRole: localUserRole,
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
      currentUserRole: localUserRole,
      projects: index.projects,
      state: null,
    });
  }
}

export async function POST(req: NextRequest) {
  const sessionUser = getSessionUserFromRequest(req);
  const clientUserId = extractClientUserId(req);
  const body = (await req.json()) as PersistedWorkspaceState & {
    action?: "create" | "rename" | "delete" | "upsert_files";
    targetProjectId?: string;
    newName?: string;
    ownerName?: string;
    files?: Array<Omit<ProjectFile, "rawFile">>;
  };

  // 1. Cloud Mode: Supabase PostgreSQL (strictly isolated per user)
  if (isSupabaseEnabled()) {
    try {
      if (
        body.action === "upsert_files" &&
        body.projectId &&
        Array.isArray(body.files)
      ) {
        const safeId = sanitizeProjectId(body.projectId);
        const authorizedIds = clientUserId
          ? await getAuthorizedProjectIdsForUser(clientUserId)
          : new Set<string>();
        if (
          !authorizedIds.has(safeId) &&
          !(clientUserId && safeId.startsWith(`proj_${clientUserId}_`))
        ) {
          return NextResponse.json(
            { error: "Anda tidak memiliki izin mengunggah file ke proyek ini." },
            { status: 403 }
          );
        }

        const nowIso = new Date().toISOString();
        const rows = body.files.map((f) => {
          const dbFileId = f.id.includes("__") ? f.id : `${safeId}__${f.id}`;
          if (f.kind === "pdf") {
            return {
              id: dbFileId,
              project_id: safeId,
              name: f.name,
              kind: "pdf",
              folder: f.folder ?? null,
              content: null,
              storage_key:
                f.pdfUrl && !f.pdfUrl.startsWith("blob:") ? f.pdfUrl : null,
              citation_key: f.citationKey ?? null,
              size_bytes: f.sizeBytes ?? 0,
              updated_at: nowIso,
            };
          }
          return {
            id: dbFileId,
            project_id: safeId,
            name: f.name,
            kind: f.kind,
            folder: f.folder ?? null,
            content: typeof f.content === "string" ? f.content : null,
            storage_key:
              f.assetUrl && !f.assetUrl.startsWith("blob:") ? f.assetUrl : null,
            citation_key: null,
            size_bytes:
              f.sizeBytes ??
              (f.content ? Buffer.byteLength(f.content, "utf-8") : 0),
            updated_at: nowIso,
          };
        });

        if (rows.length > 0) {
          await supabaseFetch("project_files", {
            method: "POST",
            prefer: "resolution=merge-duplicates",
            body: rows,
          });
        }
        return NextResponse.json({ ok: true, uploadedCount: rows.length });
      }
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
        const { projects } = await listSupabaseProjects(
          clientUserId,
          sessionUser?.name
        );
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
        const { projects } = await listSupabaseProjects(
          clientUserId,
          sessionUser?.name
        );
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
      const role = await getUserRoleForProject(targetId, clientUserId);
      if (role === "supervisor" || role === "viewer") {
        return NextResponse.json(
          {
            error:
              "Akun Supervisor/Viewer hanya dapat meninjau PDF dan memberikan feedback, tidak mengubah kode LaTeX.",
          },
          { status: 403 }
        );
      }
      const projectName = body.projectName?.trim() || "Proyek Utama";
      const resolvedOwnerName =
        sessionUser?.name || body.ownerName?.trim() || "Pemilik Proyek";

      await saveSupabaseProjectState(targetId, projectName, body, {
        userId: clientUserId,
        ownerName: resolvedOwnerName,
      });
      if (clientUserId) {
        await ensureProjectOwnerMembership(
          targetId,
          clientUserId,
          resolvedOwnerName
        );
      }

      const { projects } = await listSupabaseProjects(
        clientUserId,
        sessionUser?.name
      );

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

  // 2. Local Mode: .workspace_data/ (strictly isolated per user)
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(PROJECTS_DIR, { recursive: true });

  const index = await loadProjectsIndex(clientUserId);

  if (
    body.action === "upsert_files" &&
    body.projectId &&
    Array.isArray(body.files)
  ) {
    const safeId = sanitizeProjectId(body.projectId);
    const stateFile = getStateFilePath(safeId);
    try {
      const raw = await readFile(stateFile, "utf-8");
      const current = JSON.parse(raw) as PersistedWorkspaceState;
      const latexMap = new Map(
        (current.latexFiles ?? []).map((f) => [f.id, f])
      );
      const pdfMap = new Map(
        (current.referencePdfs ?? []).map((f) => [f.id, f])
      );
      const latexFolders = new Set(current.latexFolders ?? []);
      const pdfFolders = new Set(current.pdfFolders ?? []);

      for (const f of body.files) {
        if (f.kind === "pdf") {
          pdfMap.set(f.id, f);
          if (f.folder) pdfFolders.add(f.folder);
        } else {
          latexMap.set(f.id, f);
          if (f.folder) latexFolders.add(f.folder);
        }
      }

      const updated: PersistedWorkspaceState = {
        ...current,
        latexFiles: Array.from(latexMap.values()),
        latexFolders: Array.from(latexFolders).sort(),
        referencePdfs: Array.from(pdfMap.values()),
        pdfFolders: Array.from(pdfFolders).sort(),
      };
      await writeFile(stateFile, JSON.stringify(updated), "utf-8");
      return NextResponse.json({ ok: true, uploadedCount: body.files.length });
    } catch {
      return NextResponse.json(
        { error: "Proyek tidak ditemukan untuk menambahkan file." },
        { status: 404 }
      );
    }
  }

  if (body.action === "rename" && body.targetProjectId && body.newName) {
    const safeId = sanitizeProjectId(body.targetProjectId);
    const cleanedName = body.newName.trim();
    index.projects = index.projects.map((p) =>
      p.id === safeId
        ? {
            ...p,
            name: cleanedName,
            updatedAt: new Date().toISOString(),
            lastModifiedBy: "You",
          }
        : p
    );
    await saveProjectsIndex(index, clientUserId);
    return NextResponse.json({ ok: true, projects: index.projects });
  }

  if (body.action === "delete" && body.targetProjectId) {
    const safeId = sanitizeProjectId(body.targetProjectId);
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
      index.activeProjectId = index.projects[0]?.id ?? "";
    }
    await saveProjectsIndex(index, clientUserId);
    return NextResponse.json({
      ok: true,
      activeProjectId: index.activeProjectId,
      projects: index.projects,
    });
  }

  const defaultPersonalId = clientUserId
    ? `proj_${sanitizeProjectId(clientUserId)}_main`
    : "default";
  const rawProjectId =
    body.projectId && (!clientUserId || body.projectId !== "default")
      ? body.projectId
      : index.activeProjectId || defaultPersonalId;
  const targetId = sanitizeProjectId(rawProjectId);
  const stateFile = getStateFilePath(targetId);
  await mkdir(path.dirname(stateFile), { recursive: true });

  const projectName =
    body.projectName?.trim() ||
    index.projects.find((p) => p.id === targetId)?.name ||
    "Proyek Baru";

  let existingLocalAssets = new Map<string, string | undefined>();
  try {
    const prevRaw = await readFile(stateFile, "utf-8");
    const prevState = JSON.parse(prevRaw) as PersistedWorkspaceState;
    for (const f of prevState.latexFiles ?? []) {
      if (f.assetUrl) existingLocalAssets.set(f.id, f.assetUrl);
    }
  } catch {
    // New project file
  }

  const sanitizedState: PersistedWorkspaceState = {
    ...body,
    projectId: targetId,
    projectName,
    latexFiles: (body.latexFiles ?? []).map((f) => ({
      ...f,
      assetUrl:
        f.assetUrl === "__KEEP_EXISTING__"
          ? existingLocalAssets.get(f.id)
          : f.assetUrl,
    })),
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

  const existingSummary = index.projects.find((p) => p.id === targetId);
  const summary: ProjectSummary = {
    id: targetId,
    name: projectName,
    updatedAt: new Date().toISOString(),
    latexCount: sanitizedState.latexFiles?.length ?? 0,
    pdfCount: sanitizedState.referencePdfs?.length ?? 0,
    projectFolderPath: sanitizedState.projectFolderPath ?? null,
    pdfFolderPath: sanitizedState.pdfFolderPath ?? null,
    ownerName: existingSummary?.ownerName ?? "You",
    isOwner: existingSummary?.isOwner ?? true,
    lastModifiedBy: "You",
  };

  const existingIdx = index.projects.findIndex((p) => p.id === targetId);
  if (existingIdx >= 0) {
    index.projects[existingIdx] = summary;
  } else {
    index.projects.unshift(summary);
  }
  index.activeProjectId = targetId;
  await saveProjectsIndex(index, clientUserId);

  return NextResponse.json({
    ok: true,
    storageMode: "local",
    projectId: targetId,
    projects: index.projects,
  });
}

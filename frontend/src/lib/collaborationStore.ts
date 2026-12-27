import crypto from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import {
  ChangeLogAction,
  CollaboratorRole,
  ProjectChangeLog,
  ProjectInviteToken,
  ProjectMember,
} from "@/types/project";

const COLLAB_DIR = path.join(process.cwd(), ".workspace_data", "collab");
const MEMBERS_FILE = path.join(COLLAB_DIR, "members.json");
const TOKENS_FILE = path.join(COLLAB_DIR, "invite_tokens.json");
const LOGS_FILE = path.join(COLLAB_DIR, "change_logs.json");

function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
    .replace(/\/+$/, "")
    .replace(/\/rest\/v1$/i, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return { url, key };
}

export function isSupabaseEnabled(): boolean {
  const { url, key } = getSupabaseConfig();
  return Boolean(url && key);
}

export async function supabaseFetch(
  table: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    query?: string;
    body?: unknown;
    prefer?: string;
  } = {}
) {
  const { url: baseUrl, key } = getSupabaseConfig();
  const url = `${baseUrl}/rest/v1/${table}${options.query ? `?${options.query}` : ""}`;
  const isLegacyJwt = Boolean(key && key.startsWith("eyJ"));
  const headers: Record<string, string> = {
    apikey: key!,
    "Content-Type": "application/json",
    ...(isLegacyJwt ? { Authorization: `Bearer ${key!}` } : {}),
    ...(options.prefer ? { Prefer: options.prefer } : {}),
  };

  const res = await fetch(url, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Supabase error (${res.status}): ${errText}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function ensureSupabaseProject(projectId: string, projectName?: string) {
  await supabaseFetch("projects", {
    method: "POST",
    prefer: "resolution=ignore-duplicates",
    body: {
      id: projectId,
      name: projectName?.trim() || (projectId === "default" ? "Proyek Utama" : projectId),
    },
  });
}

async function readLocalJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(filePath, "utf-8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeLocalJson<T>(filePath: string, data: T): Promise<void> {
  await mkdir(COLLAB_DIR, { recursive: true });
  await writeFile(filePath, JSON.stringify(data), "utf-8");
}

/**
 * Generates an easy-to-share invite token code like `CT-8F4K-92XA`.
 */
export function generateInviteTokenCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // excludes ambiguous 0/O/1/I
  const bytes = crypto.randomBytes(8);
  let part1 = "";
  let part2 = "";
  for (let i = 0; i < 4; i++) {
    part1 += alphabet[bytes[i] % alphabet.length];
    part2 += alphabet[bytes[i + 4] % alphabet.length];
  }
  return `CT-${part1}-${part2}`;
}

/**
 * Computes a compact unified-style line diff and +/- line counts.
 */
export function computeCompactDiff(
  prevContent: string,
  nextContent: string,
  maxDiffLines = 80
): { addedLines: number; removedLines: number; diffPatch: string } {
  const oldLines = prevContent ? prevContent.split(/\r?\n/) : [];
  const newLines = nextContent ? nextContent.split(/\r?\n/) : [];

  const oldSet = new Map<string, number>();
  for (const line of oldLines) {
    oldSet.set(line, (oldSet.get(line) ?? 0) + 1);
  }
  const newSet = new Map<string, number>();
  for (const line of newLines) {
    newSet.set(line, (newSet.get(line) ?? 0) + 1);
  }

  const diffChunks: string[] = [];
  let addedLines = 0;
  let removedLines = 0;

  const maxLen = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < maxLen; i++) {
    const a = oldLines[i];
    const b = newLines[i];
    if (a === b) continue;

    if (a !== undefined && b !== undefined) {
      removedLines++;
      addedLines++;
      if (diffChunks.length < maxDiffLines) {
        diffChunks.push(`- [L${i + 1}] ${a}`);
        diffChunks.push(`+ [L${i + 1}] ${b}`);
      }
    } else if (a !== undefined) {
      removedLines++;
      if (diffChunks.length < maxDiffLines) {
        diffChunks.push(`- [L${i + 1}] ${a}`);
      }
    } else if (b !== undefined) {
      addedLines++;
      if (diffChunks.length < maxDiffLines) {
        diffChunks.push(`+ [L${i + 1}] ${b}`);
      }
    }
  }

  if (addedLines + removedLines > maxDiffLines) {
    diffChunks.push(`... (${addedLines + removedLines - maxDiffLines} baris perubahan lainnya)`);
  }

  return {
    addedLines,
    removedLines,
    diffPatch: diffChunks.join("\n"),
  };
}

// ============================================================================
// Members & Invite Tokens
// ============================================================================

function cleanTokenForDisplay(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  if (raw.startsWith("owner:")) return undefined;
  const idx = raw.indexOf("|uid:");
  return idx >= 0 ? raw.slice(0, idx) : raw;
}

export async function ensureProjectOwnerMembership(
  projectId: string,
  clientUserId: string,
  displayName?: string
): Promise<void> {
  const safeUid = clientUserId.replace(/[^a-zA-Z0-9_-]/g, "").trim();
  if (!safeUid || !isSupabaseEnabled()) return;

  const marker = `uid:${safeUid}`;
  const existing = (await supabaseFetch("project_members", {
    query: `project_id=eq.${encodeURIComponent(projectId)}&joined_via_token=like.*${encodeURIComponent(marker)}*&limit=1`,
  })) as Array<Record<string, unknown>>;

  if (existing && existing.length > 0) return;

  await supabaseFetch("project_members", {
    method: "POST",
    body: {
      project_id: projectId,
      display_name: displayName?.trim() || "Pemilik Proyek",
      email: null,
      role: "owner",
      joined_via_token: `owner:${marker}`,
    },
  });
}

export async function getAuthorizedProjectIdsForUser(
  clientUserId: string
): Promise<Set<string>> {
  const safeUid = clientUserId.replace(/[^a-zA-Z0-9_-]/g, "").trim();
  const ids = new Set<string>();
  if (!safeUid || !isSupabaseEnabled()) return ids;

  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      safeUid
    );
  const marker = `uid:${safeUid}`;

  const queries: Promise<Array<Record<string, unknown>>>[] = [
    supabaseFetch("project_members", {
      query: `joined_via_token=like.*${encodeURIComponent(marker)}*&select=project_id&limit=200`,
    }) as Promise<Array<Record<string, unknown>>>,
    supabaseFetch("projects", {
      query: `id=like.${encodeURIComponent(`proj_${safeUid}_`)}*&select=id&limit=200`,
    }) as Promise<Array<Record<string, unknown>>>,
  ];

  if (isUuid) {
    queries.push(
      supabaseFetch("projects", {
        query: `owner_id=eq.${encodeURIComponent(safeUid)}&select=id&limit=200`,
      }) as Promise<Array<Record<string, unknown>>>,
      supabaseFetch("project_members", {
        query: `user_id=eq.${encodeURIComponent(safeUid)}&select=project_id&limit=200`,
      }) as Promise<Array<Record<string, unknown>>>
    );
  }

  const results = await Promise.all(queries.map((q) => q.catch(() => [])));
  for (const rows of results) {
    for (const r of rows ?? []) {
      const pid = r.project_id ?? r.id;
      if (pid) ids.add(String(pid));
    }
  }
  return ids;
}

export async function listProjectMembers(projectId: string): Promise<ProjectMember[]> {
  if (isSupabaseEnabled()) {
    const rows = (await supabaseFetch("project_members", {
      query: `project_id=eq.${encodeURIComponent(projectId)}&order=joined_at.asc`,
    })) as Array<Record<string, unknown>>;
    return (rows ?? []).map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      displayName: String(r.display_name),
      email: r.email ? String(r.email) : undefined,
      role: (r.role as CollaboratorRole) ?? "editor",
      joinedViaToken: cleanTokenForDisplay(
        r.joined_via_token ? String(r.joined_via_token) : undefined
      ),
      joinedAt: String(r.joined_at),
    }));
  }

  const all = await readLocalJson<ProjectMember[]>(MEMBERS_FILE, []);
  return all.filter((m) => m.projectId === projectId);
}

export async function listProjectTokens(projectId: string): Promise<ProjectInviteToken[]> {
  if (isSupabaseEnabled()) {
    const rows = (await supabaseFetch("project_invite_tokens", {
      query: `project_id=eq.${encodeURIComponent(projectId)}&order=created_at.desc`,
    })) as Array<Record<string, unknown>>;
    return (rows ?? []).map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      token: String(r.token),
      role: (r.role as "editor" | "viewer") ?? "editor",
      createdByName: String(r.created_by_name),
      maxUses: Number(r.max_uses ?? 10),
      usedCount: Number(r.used_count ?? 0),
      expiresAt: String(r.expires_at),
      revoked: Boolean(r.revoked),
      createdAt: String(r.created_at),
    }));
  }

  const all = await readLocalJson<ProjectInviteToken[]>(TOKENS_FILE, []);
  return all
    .filter((t) => t.projectId === projectId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createInviteToken(params: {
  projectId: string;
  projectName?: string;
  role: "editor" | "viewer";
  createdByName: string;
  expiresInHours: number;
  maxUses: number;
}): Promise<ProjectInviteToken> {
  const token = generateInviteTokenCode();
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + Math.max(1, params.expiresInHours) * 3600 * 1000
  ).toISOString();

  if (isSupabaseEnabled()) {
    await ensureSupabaseProject(params.projectId, params.projectName);
    const rows = (await supabaseFetch("project_invite_tokens", {
      method: "POST",
      prefer: "return=representation",
      body: {
        project_id: params.projectId,
        token,
        role: params.role,
        created_by_name: params.createdByName,
        max_uses: params.maxUses,
        used_count: 0,
        expires_at: expiresAt,
        revoked: false,
      },
    })) as Array<Record<string, unknown>>;
    const r = rows[0];
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      projectName: params.projectName,
      token: String(r.token),
      role: r.role as "editor" | "viewer",
      createdByName: String(r.created_by_name),
      maxUses: Number(r.max_uses),
      usedCount: Number(r.used_count),
      expiresAt: String(r.expires_at),
      revoked: Boolean(r.revoked),
      createdAt: String(r.created_at),
    };
  }

  const record: ProjectInviteToken = {
    id: `tok-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    projectId: params.projectId,
    projectName: params.projectName,
    token,
    role: params.role,
    createdByName: params.createdByName,
    maxUses: params.maxUses,
    usedCount: 0,
    expiresAt,
    revoked: false,
    createdAt: now.toISOString(),
  };

  const all = await readLocalJson<ProjectInviteToken[]>(TOKENS_FILE, []);
  all.unshift(record);
  await writeLocalJson(TOKENS_FILE, all);
  return record;
}

export async function revokeInviteToken(tokenId: string): Promise<void> {
  if (isSupabaseEnabled()) {
    await supabaseFetch("project_invite_tokens", {
      method: "PATCH",
      query: `id=eq.${encodeURIComponent(tokenId)}`,
      body: { revoked: true },
    });
    return;
  }

  const all = await readLocalJson<ProjectInviteToken[]>(TOKENS_FILE, []);
  const updated = all.map((t) =>
    t.id === tokenId ? { ...t, revoked: true } : t
  );
  await writeLocalJson(TOKENS_FILE, updated);
}

export async function removeProjectMember(memberId: string): Promise<void> {
  if (isSupabaseEnabled()) {
    await supabaseFetch("project_members", {
      method: "DELETE",
      query: `id=eq.${encodeURIComponent(memberId)}`,
    });
    return;
  }

  const all = await readLocalJson<ProjectMember[]>(MEMBERS_FILE, []);
  await writeLocalJson(
    MEMBERS_FILE,
    all.filter((m) => m.id !== memberId)
  );
}

export async function updateMemberRole(
  memberId: string,
  role: CollaboratorRole
): Promise<void> {
  if (isSupabaseEnabled()) {
    await supabaseFetch("project_members", {
      method: "PATCH",
      query: `id=eq.${encodeURIComponent(memberId)}`,
      body: { role },
    });
    return;
  }

  const all = await readLocalJson<ProjectMember[]>(MEMBERS_FILE, []);
  await writeLocalJson(
    MEMBERS_FILE,
    all.map((m) => (m.id === memberId ? { ...m, role } : m))
  );
}

export async function redeemInviteToken(params: {
  token: string;
  displayName: string;
  email?: string;
  clientUserId?: string;
}): Promise<{
  member: ProjectMember;
  projectId: string;
  projectName?: string;
  role: "editor" | "viewer";
}> {
  const normalizedToken = params.token.trim().toUpperCase();
  const displayName = params.displayName.trim() || "Kolaborator";
  const email = params.email?.trim() || undefined;
  const safeUid = params.clientUserId
    ?.replace(/[^a-zA-Z0-9_-]/g, "")
    .trim();
  const storedTokenMarker = safeUid
    ? `${normalizedToken}|uid:${safeUid}`
    : normalizedToken;

  if (isSupabaseEnabled()) {
    const rows = (await supabaseFetch("project_invite_tokens", {
      query: `token=eq.${encodeURIComponent(normalizedToken)}&limit=1`,
    })) as Array<Record<string, unknown>>;

    const tok = rows?.[0];
    if (!tok) {
      throw new Error("Kode token tidak ditemukan. Periksa kembali penulisan kode.");
    }
    if (tok.revoked) {
      throw new Error("Kode token ini sudah dicabut oleh pemilik proyek.");
    }
    if (new Date(String(tok.expires_at)).getTime() < Date.now()) {
      throw new Error("Kode token ini sudah kedaluwarsa.");
    }
    if (Number(tok.used_count) >= Number(tok.max_uses)) {
      throw new Error("Batas maksimum penggunaan kode token ini sudah tercapai.");
    }

    const projectId = String(tok.project_id);
    const role = (tok.role as "editor" | "viewer") ?? "editor";

    const inserted = (await supabaseFetch("project_members", {
      method: "POST",
      prefer: "return=representation",
      body: {
        project_id: projectId,
        display_name: displayName,
        email: email ?? null,
        role,
        joined_via_token: storedTokenMarker,
      },
    })) as Array<Record<string, unknown>>;

    await supabaseFetch("project_invite_tokens", {
      method: "PATCH",
      query: `id=eq.${encodeURIComponent(String(tok.id))}`,
      body: { used_count: Number(tok.used_count) + 1 },
    });

    const m = inserted[0];
    return {
      projectId,
      role,
      member: {
        id: String(m.id),
        projectId,
        displayName,
        email,
        role,
        joinedViaToken: normalizedToken,
        joinedAt: String(m.joined_at),
      },
    };
  }

  // Local fallback
  const allTokens = await readLocalJson<ProjectInviteToken[]>(TOKENS_FILE, []);
  const tokenIdx = allTokens.findIndex(
    (t) => t.token.toUpperCase() === normalizedToken
  );
  if (tokenIdx < 0) {
    throw new Error("Kode token tidak ditemukan. Periksa kembali penulisan kode.");
  }
  const tok = allTokens[tokenIdx];
  if (tok.revoked) {
    throw new Error("Kode token ini sudah dicabut oleh pemilik proyek.");
  }
  if (new Date(tok.expiresAt).getTime() < Date.now()) {
    throw new Error("Kode token ini sudah kedaluwarsa.");
  }
  if (tok.usedCount >= tok.maxUses) {
    throw new Error("Batas maksimum penggunaan kode token ini sudah tercapai.");
  }

  const allMembers = await readLocalJson<ProjectMember[]>(MEMBERS_FILE, []);
  const existing = allMembers.find(
    (m) =>
      m.projectId === tok.projectId &&
      ((email && m.email?.toLowerCase() === email.toLowerCase()) ||
        m.displayName.toLowerCase() === displayName.toLowerCase())
  );

  let member: ProjectMember;
  if (existing) {
    existing.role = tok.role;
    existing.joinedViaToken = normalizedToken;
    member = existing;
  } else {
    member = {
      id: `mem-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
      projectId: tok.projectId,
      displayName,
      email,
      role: tok.role,
      joinedViaToken: normalizedToken,
      joinedAt: new Date().toISOString(),
    };
    allMembers.push(member);
  }

  allTokens[tokenIdx] = { ...tok, usedCount: tok.usedCount + 1 };
  await Promise.all([
    writeLocalJson(TOKENS_FILE, allTokens),
    writeLocalJson(MEMBERS_FILE, allMembers),
  ]);

  return {
    member,
    projectId: tok.projectId,
    projectName: tok.projectName,
    role: tok.role,
  };
}

// ============================================================================
// Change Logs (Audit Trail + Compact Diff + Snapshot Restore)
// ============================================================================

const MAX_LOCAL_LOGS_PER_PROJECT = 300;

export async function listChangeLogs(
  projectId: string,
  limit = 100
): Promise<ProjectChangeLog[]> {
  if (isSupabaseEnabled()) {
    const rows = (await supabaseFetch("project_change_logs", {
      query: `project_id=eq.${encodeURIComponent(projectId)}&order=created_at.desc&limit=${limit}`,
    })) as Array<Record<string, unknown>>;

    return (rows ?? []).map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      fileId: r.file_id ? String(r.file_id) : undefined,
      fileName: r.file_name ? String(r.file_name) : undefined,
      actorId: String(r.actor_id),
      actorName: String(r.actor_name),
      action: r.action as ChangeLogAction,
      summary: String(r.summary),
      addedLines: Number(r.added_lines ?? 0),
      removedLines: Number(r.removed_lines ?? 0),
      diffPatch: r.diff_patch ? String(r.diff_patch) : undefined,
      contentSnapshot: r.content_snapshot ? String(r.content_snapshot) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  const all = await readLocalJson<ProjectChangeLog[]>(LOGS_FILE, []);
  return all
    .filter((l) => l.projectId === projectId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export async function appendChangeLog(entry: {
  projectId: string;
  fileId?: string;
  fileName?: string;
  actorId: string;
  actorName: string;
  action: ChangeLogAction;
  summary: string;
  prevContent?: string;
  nextContent?: string;
  saveSnapshot?: boolean;
}): Promise<ProjectChangeLog> {
  let addedLines = 0;
  let removedLines = 0;
  let diffPatch: string | undefined;

  if (
    typeof entry.prevContent === "string" &&
    typeof entry.nextContent === "string"
  ) {
    const diff = computeCompactDiff(entry.prevContent, entry.nextContent);
    addedLines = diff.addedLines;
    removedLines = diff.removedLines;
    diffPatch = diff.diffPatch || undefined;
  }

  // Keep snapshot only for text files under 250 KB to stay lean on free-tier DB
  const contentSnapshot =
    entry.saveSnapshot &&
    typeof entry.nextContent === "string" &&
    entry.nextContent.length <= 250_000
      ? entry.nextContent
      : undefined;

  if (isSupabaseEnabled()) {
    await ensureSupabaseProject(entry.projectId);
    const rows = (await supabaseFetch("project_change_logs", {
      method: "POST",
      prefer: "return=representation",
      body: {
        project_id: entry.projectId,
        file_id: entry.fileId ?? null,
        file_name: entry.fileName ?? null,
        actor_id: entry.actorId,
        actor_name: entry.actorName,
        action: entry.action,
        summary: entry.summary,
        added_lines: addedLines,
        removed_lines: removedLines,
        diff_patch: diffPatch ?? null,
        content_snapshot: contentSnapshot ?? null,
      },
    })) as Array<Record<string, unknown>>;

    const r = rows[0];
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      fileId: r.file_id ? String(r.file_id) : undefined,
      fileName: r.file_name ? String(r.file_name) : undefined,
      actorId: String(r.actor_id),
      actorName: String(r.actor_name),
      action: r.action as ChangeLogAction,
      summary: String(r.summary),
      addedLines: Number(r.added_lines ?? 0),
      removedLines: Number(r.removed_lines ?? 0),
      diffPatch: r.diff_patch ? String(r.diff_patch) : undefined,
      contentSnapshot: r.content_snapshot ? String(r.content_snapshot) : undefined,
      createdAt: String(r.created_at),
    };
  }

  const record: ProjectChangeLog = {
    id: `log-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    projectId: entry.projectId,
    fileId: entry.fileId,
    fileName: entry.fileName,
    actorId: entry.actorId,
    actorName: entry.actorName,
    action: entry.action,
    summary: entry.summary,
    addedLines,
    removedLines,
    diffPatch,
    contentSnapshot,
    createdAt: new Date().toISOString(),
  };

  const all = await readLocalJson<ProjectChangeLog[]>(LOGS_FILE, []);
  all.unshift(record);

  // Enforce retention cap per project so local/free-tier storage stays lean
  const perProjectCount = new Map<string, number>();
  const trimmed = all.filter((item) => {
    const c = (perProjectCount.get(item.projectId) ?? 0) + 1;
    perProjectCount.set(item.projectId, c);
    return c <= MAX_LOCAL_LOGS_PER_PROJECT;
  });

  await writeLocalJson(LOGS_FILE, trimmed);
  return record;
}

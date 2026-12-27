import crypto from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import {
  AnnotationKind,
  ChangeLogAction,
  CollaboratorRole,
  InviteRole,
  NormalizedRect,
  ProjectChangeLog,
  ProjectInviteToken,
  ProjectMember,
  SupervisorAnnotation,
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
 * Generates an easy-to-share invite token code like `CT-8F4K-92XA`
 * (or `CTS-8F4K-92XA` for dedicated Supervisor PDF-review invites).
 */
export function generateInviteTokenCode(role: InviteRole = "editor"): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // excludes ambiguous 0/O/1/I
  const bytes = crypto.randomBytes(8);
  let part1 = "";
  let part2 = "";
  for (let i = 0; i < 4; i++) {
    part1 += alphabet[bytes[i] % alphabet.length];
    part2 += alphabet[bytes[i + 4] % alphabet.length];
  }
  const prefix = role === "supervisor" ? "CTS" : "CT";
  return `${prefix}-${part1}-${part2}`;
}

function decodeMemberRole(
  dbRole: unknown,
  joinedViaToken?: unknown
): CollaboratorRole {
  const tok = String(joinedViaToken ?? "");
  if (tok.includes("|role:supervisor") || tok.startsWith("CTS-")) {
    return "supervisor";
  }
  const r = String(dbRole ?? "editor");
  if (r === "owner" || r === "editor" || r === "viewer" || r === "supervisor") {
    return r;
  }
  return "editor";
}

function decodeTokenRole(dbRole: unknown, token: unknown): InviteRole {
  if (String(token ?? "").toUpperCase().startsWith("CTS-")) {
    return "supervisor";
  }
  const r = String(dbRole ?? "editor");
  if (r === "viewer" || r === "supervisor") return r;
  return "editor";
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
  const idx = raw.indexOf("|");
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

export async function getUserRoleForProject(
  projectId: string,
  clientUserId: string | null
): Promise<CollaboratorRole> {
  if (!clientUserId) return "owner";
  const safeUid = clientUserId.replace(/[^a-zA-Z0-9_-]/g, "").trim();
  if (!safeUid) return "owner";

  if (projectId.startsWith(`proj_${safeUid}_`)) return "owner";

  if (isSupabaseEnabled()) {
    try {
      const [projRows, memberRows] = await Promise.all([
        supabaseFetch("projects", {
          query: `id=eq.${encodeURIComponent(projectId)}&select=owner_id&limit=1`,
        }) as Promise<Array<Record<string, unknown>>>,
        supabaseFetch("project_members", {
          query: `project_id=eq.${encodeURIComponent(projectId)}&select=user_id,role,joined_via_token&limit=200`,
        }) as Promise<Array<Record<string, unknown>>>,
      ]);

      if (projRows?.[0] && String(projRows[0].owner_id ?? "") === safeUid) {
        return "owner";
      }

      const marker = `uid:${safeUid}`;
      const matched = (memberRows ?? []).filter((m) => {
        const tok = String(m.joined_via_token ?? "");
        const uid = String(m.user_id ?? "");
        return uid === safeUid || tok.includes(marker);
      });

      if (matched.length > 0) {
        // Prefer highest privilege if user has multiple rows (owner > editor > supervisor > viewer)
        const roles = matched.map((m) =>
          decodeMemberRole(m.role, m.joined_via_token)
        );
        if (roles.includes("owner")) return "owner";
        if (roles.includes("editor")) return "editor";
        if (roles.includes("supervisor")) return "supervisor";
        return "viewer";
      }
    } catch {
      // Fallback
    }
    return "owner";
  }

  // Local mode: check local members.json
  const all = await readLocalJson<ProjectMember[]>(MEMBERS_FILE, []);
  const mine = all.find(
    (m) =>
      m.projectId === projectId &&
      (m.id.includes(safeUid) || m.joinedViaToken?.includes(safeUid))
  );
  return mine?.role ?? "owner";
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
      role: decodeMemberRole(r.role, r.joined_via_token),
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
      role: decodeTokenRole(r.role, r.token),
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
  role: InviteRole;
  createdByName: string;
  expiresInHours: number;
  maxUses: number;
}): Promise<ProjectInviteToken> {
  const token = generateInviteTokenCode(params.role);
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + Math.max(1, params.expiresInHours) * 3600 * 1000
  ).toISOString();

  if (isSupabaseEnabled()) {
    await ensureSupabaseProject(params.projectId, params.projectName);
    // DB schema CHECK allows ('editor','viewer'); supervisor tokens use CTS- prefix + DB role 'viewer'
    const dbRole = params.role === "supervisor" ? "viewer" : params.role;
    const rows = (await supabaseFetch("project_invite_tokens", {
      method: "POST",
      prefer: "return=representation",
      body: {
        project_id: params.projectId,
        token,
        role: dbRole,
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
      role: decodeTokenRole(r.role, r.token),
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
    const existing = (await supabaseFetch("project_members", {
      query: `id=eq.${encodeURIComponent(memberId)}&select=joined_via_token&limit=1`,
    })) as Array<Record<string, unknown>>;
    const currentTok = String(existing?.[0]?.joined_via_token ?? "").replace(
      /\|role:supervisor/g,
      ""
    );
    const dbRole = role === "supervisor" ? "viewer" : role;
    const nextTok =
      role === "supervisor"
        ? `${currentTok || "manual"}|role:supervisor`
        : currentTok || null;

    await supabaseFetch("project_members", {
      method: "PATCH",
      query: `id=eq.${encodeURIComponent(memberId)}`,
      body: { role: dbRole, joined_via_token: nextTok },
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
  role: InviteRole;
}> {
  const normalizedToken = params.token.trim().toUpperCase();
  const displayName = params.displayName.trim() || "Kolaborator";
  const email = params.email?.trim() || undefined;
  const safeUid = params.clientUserId
    ?.replace(/[^a-zA-Z0-9_-]/g, "")
    .trim();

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
    const role = decodeTokenRole(tok.role, tok.token);
    const dbRole = role === "supervisor" ? "viewer" : role;
    const roleTag = role === "supervisor" ? "|role:supervisor" : "";
    const storedTokenMarker = safeUid
      ? `${normalizedToken}${roleTag}|uid:${safeUid}`
      : `${normalizedToken}${roleTag}`;

    const inserted = (await supabaseFetch("project_members", {
      method: "POST",
      prefer: "return=representation",
      body: {
        project_id: projectId,
        display_name: displayName,
        email: email ?? null,
        role: dbRole,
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
    existing.joinedViaToken = safeUid
      ? `${normalizedToken}|uid:${safeUid}`
      : normalizedToken;
    member = existing;
  } else {
    member = {
      id: safeUid
        ? `mem-${safeUid}-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`
        : `mem-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
      projectId: tok.projectId,
      displayName,
      email,
      role: tok.role,
      joinedViaToken: safeUid
        ? `${normalizedToken}|uid:${safeUid}`
        : normalizedToken,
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

// ============================================================================
// Supervisor PDF Annotations (Zero-Migration Storage)
// Stored in Supabase `project_files` as a hidden `__system__` JSON row so no
// manual SQL migration is required, with local disk JSON fallback.
// ============================================================================

export const ANNOTATIONS_SYSTEM_FOLDER = "__system__";
export const ANNOTATIONS_FILE_NAME = ".citetrace_annotations.json";

export function getAnnotationsRowId(projectId: string): string {
  return `${projectId}__supervisor_annotations`;
}

function getLocalAnnotationsFile(projectId: string): string {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, "") || "default";
  return path.join(COLLAB_DIR, `annotations_${safeId}.json`);
}

async function saveProjectAnnotationsList(
  projectId: string,
  list: SupervisorAnnotation[]
): Promise<void> {
  if (isSupabaseEnabled()) {
    await ensureSupabaseProject(projectId);
    const serialized = JSON.stringify(list);
    await supabaseFetch("project_files", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: {
        id: getAnnotationsRowId(projectId),
        project_id: projectId,
        name: ANNOTATIONS_FILE_NAME,
        kind: "sty",
        folder: ANNOTATIONS_SYSTEM_FOLDER,
        content: serialized,
        storage_key: null,
        citation_key: null,
        size_bytes: Buffer.byteLength(serialized, "utf-8"),
        updated_at: new Date().toISOString(),
      },
    });
    return;
  }

  await writeLocalJson(getLocalAnnotationsFile(projectId), list);
}

export async function listProjectAnnotations(
  projectId: string
): Promise<SupervisorAnnotation[]> {
  if (isSupabaseEnabled()) {
    try {
      const rows = (await supabaseFetch("project_files", {
        query: `id=eq.${encodeURIComponent(getAnnotationsRowId(projectId))}&select=content&limit=1`,
      })) as Array<Record<string, unknown>>;
      const raw = rows?.[0]?.content;
      if (typeof raw === "string" && raw.trim()) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as SupervisorAnnotation[];
      }
    } catch {
      return [];
    }
    return [];
  }

  return readLocalJson<SupervisorAnnotation[]>(
    getLocalAnnotationsFile(projectId),
    []
  );
}

export async function createProjectAnnotation(params: {
  projectId: string;
  pageNumber: number;
  kind: AnnotationKind;
  selectedText: string;
  comment: string;
  authorId: string;
  authorName: string;
  authorRole: CollaboratorRole;
  lineBoxes: NormalizedRect[];
}): Promise<SupervisorAnnotation> {
  const list = await listProjectAnnotations(params.projectId);
  const created: SupervisorAnnotation = {
    id: `ann-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    projectId: params.projectId,
    pageNumber: Math.max(1, Math.round(params.pageNumber)),
    kind: params.kind === "strikethrough" ? "strikethrough" : "highlight",
    selectedText: params.selectedText.trim().slice(0, 1200),
    comment: params.comment.trim().slice(0, 4000),
    authorId: params.authorId,
    authorName: params.authorName.trim() || "Supervisor",
    authorRole: params.authorRole,
    lineBoxes: Array.isArray(params.lineBoxes) ? params.lineBoxes.slice(0, 40) : [],
    resolved: false,
    replies: [],
    createdAt: new Date().toISOString(),
  };

  list.push(created);
  await saveProjectAnnotationsList(params.projectId, list);
  return created;
}

export async function updateProjectAnnotation(params: {
  projectId: string;
  annotationId: string;
  resolved?: boolean;
  comment?: string;
  reply?: {
    authorName: string;
    authorRole: CollaboratorRole;
    text: string;
  };
}): Promise<SupervisorAnnotation | null> {
  const list = await listProjectAnnotations(params.projectId);
  let updatedItem: SupervisorAnnotation | null = null;

  const next = list.map((item) => {
    if (item.id !== params.annotationId) return item;
    const copy: SupervisorAnnotation = {
      ...item,
      replies: [...(item.replies ?? [])],
    };
    if (typeof params.resolved === "boolean") {
      copy.resolved = params.resolved;
    }
    if (typeof params.comment === "string" && params.comment.trim()) {
      copy.comment = params.comment.trim().slice(0, 4000);
    }
    if (params.reply && params.reply.text.trim()) {
      copy.replies.push({
        id: `rep-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        authorName: params.reply.authorName.trim() || "Pengguna",
        authorRole: params.reply.authorRole,
        text: params.reply.text.trim().slice(0, 2000),
        createdAt: new Date().toISOString(),
      });
    }
    updatedItem = copy;
    return copy;
  });

  if (!updatedItem) return null;
  await saveProjectAnnotationsList(params.projectId, next);
  return updatedItem;
}

export async function deleteProjectAnnotation(
  projectId: string,
  annotationId: string
): Promise<boolean> {
  const list = await listProjectAnnotations(projectId);
  const next = list.filter((item) => item.id !== annotationId);
  if (next.length === list.length) return false;
  await saveProjectAnnotationsList(projectId, next);
  return true;
}

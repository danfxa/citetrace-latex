"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  CollaboratorRole,
  InviteRole,
  ProjectInviteToken,
  ProjectMember,
} from "@/types/project";

interface CollaborationModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
  clientUserId: string;
  currentUserName: string;
  onChangeUserName: (name: string) => void;
  onJoinedProject: (projectId: string, role: InviteRole) => void;
}

export default function CollaborationModal({
  isOpen,
  onClose,
  projectId,
  projectName,
  clientUserId,
  currentUserName,
  onChangeUserName,
  onJoinedProject,
}: CollaborationModalProps) {
  const [activeTab, setActiveTab] = useState<"manage" | "join">("manage");
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [tokens, setTokens] = useState<ProjectInviteToken[]>([]);
  const [storageMode, setStorageMode] = useState<"local" | "supabase">("local");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Form Buat Token Baru
  const [inviteRole, setInviteRole] = useState<InviteRole>("editor");
  const [expiresInHours, setExpiresInHours] = useState<number>(24 * 7);
  const [maxUses, setMaxUses] = useState<number>(10);
  const [isGenerating, setIsGenerating] = useState(false);
  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);

  // Form Gabung Proyek via Kode Token
  const [joinTokenInput, setJoinTokenInput] = useState("");
  const [joinDisplayName, setJoinDisplayName] = useState(currentUserName);
  const [joinEmail, setJoinEmail] = useState("");
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    setJoinDisplayName(currentUserName);
  }, [currentUserName]);

  const fetchCollaborators = useCallback(async () => {
    if (!projectId) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/projects/collaborators?projectId=${encodeURIComponent(projectId)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Gagal memuat kolaborator.");
      setMembers(data.members ?? []);
      setTokens(data.tokens ?? []);
      if (data.storageMode) setStorageMode(data.storageMode);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal memuat data kolaborasi."
      );
    } finally {
      setIsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setSuccessMsg(null);
      fetchCollaborators();
    }
  }, [isOpen, fetchCollaborators]);

  if (!isOpen) return null;

  const handleGenerateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsGenerating(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/projects/collaborators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate-token",
          projectId,
          projectName,
          role: inviteRole,
          createdByName: currentUserName,
          expiresInHours,
          maxUses,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Gagal membuat kode token.");
      setSuccessMsg(`Kode token baru berhasil dibuat: ${data.token.token}`);
      await fetchCollaborators();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal membuat kode token."
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyToken = (tok: ProjectInviteToken) => {
    navigator.clipboard?.writeText(tok.token).catch(() => {});
    setCopiedTokenId(tok.id);
    setTimeout(() => setCopiedTokenId(null), 2000);
  };

  const handleRevokeToken = async (tokenId: string) => {
    try {
      await fetch(
        `/api/projects/collaborators?tokenId=${encodeURIComponent(
          tokenId
        )}&projectId=${encodeURIComponent(
          projectId
        )}&actorName=${encodeURIComponent(currentUserName)}`,
        { method: "DELETE" }
      );
      await fetchCollaborators();
    } catch {
      setErrorMsg("Gagal mencabut token.");
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    try {
      await fetch(
        `/api/projects/collaborators?memberId=${encodeURIComponent(memberId)}`,
        { method: "DELETE" }
      );
      await fetchCollaborators();
    } catch {
      setErrorMsg("Gagal menghapus kolaborator.");
    }
  };

  const handleChangeMemberRole = async (
    memberId: string,
    role: CollaboratorRole
  ) => {
    try {
      await fetch("/api/projects/collaborators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update-role",
          memberId,
          role,
        }),
      });
      await fetchCollaborators();
    } catch {
      setErrorMsg("Gagal memperbarui peran kolaborator.");
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinTokenInput.trim()) return;
    setIsJoining(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/projects/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": clientUserId,
        },
        body: JSON.stringify({
          token: joinTokenInput.trim().toUpperCase(),
          displayName: joinDisplayName.trim() || "Kolaborator",
          email: joinEmail.trim() || undefined,
          clientUserId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Kode token tidak valid.");

      if (joinDisplayName.trim()) {
        onChangeUserName(joinDisplayName.trim());
      }
      setSuccessMsg(
        `Berhasil bergabung ke proyek sebagai ${
          data.role === "supervisor"
            ? "Supervisor (Review PDF & Feedback)"
            : data.role === "editor"
            ? "Editor"
            : "Viewer"
        }!`
      );
      setJoinTokenInput("");
      onJoinedProject(data.projectId, data.role);
      await fetchCollaborators();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal bergabung dengan token."
      );
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-subtle bg-surface text-main shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-subtle bg-panel px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 text-accent">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-main">
                Kolaborator Proyek — {projectName}
              </h2>
              <p className="text-[11px] text-muted">
                Undang kolaborator dengan kode token aman • Mode:{" "}
                <span className="font-mono font-semibold text-accent">
                  {storageMode === "supabase" ? "Supabase Cloud" : "Lokal"}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-main transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-subtle bg-panel/60 px-5 gap-4">
          <button
            type="button"
            onClick={() => {
              setActiveTab("manage");
              setErrorMsg(null);
            }}
            className={`flex items-center gap-1.5 border-b-2 py-2.5 text-xs font-semibold transition ${
              activeTab === "manage"
                ? "border-accent text-accent"
                : "border-transparent text-secondary hover:text-main"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Undang &amp; Kelola ({members.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("join");
              setErrorMsg(null);
            }}
            className={`flex items-center gap-1.5 border-b-2 py-2.5 text-xs font-semibold transition ${
              activeTab === "join"
                ? "border-accent text-accent"
                : "border-transparent text-secondary hover:text-main"
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Gabung dengan Kode Token</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-400">
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="font-medium">{successMsg}</span>
            </div>
          )}

          {activeTab === "manage" ? (
            <>
              {/* Identitas Penulis Aktif */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-subtle bg-panel/50 px-3.5 py-2.5 text-xs">
                <span className="text-secondary font-medium">
                  Nama Anda di Log Perubahan:
                </span>
                <input
                  type="text"
                  value={currentUserName}
                  onChange={(e) => onChangeUserName(e.target.value)}
                  placeholder="Nama Anda..."
                  className="rounded-lg border border-subtle bg-surface px-2.5 py-1 text-xs font-semibold text-main focus:border-accent focus:outline-none w-48"
                />
              </div>

              {/* Form Generate Token Undangan */}
              <form
                onSubmit={handleGenerateToken}
                className="rounded-xl border border-accent/30 bg-active/20 p-4 space-y-3"
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-accent">
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Buat Kode Token Undangan Baru</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-[11px] text-secondary font-medium">
                      Hak Akses
                    </span>
                    <select
                      value={inviteRole}
                      onChange={(e) =>
                        setInviteRole(e.target.value as InviteRole)
                      }
                      className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs text-main focus:border-accent focus:outline-none"
                    >
                      <option value="editor">Editor (Bisa Edit &amp; Compile)</option>
                      <option value="supervisor">
                        Supervisor (Review PDF, Coret/Tandai &amp; Komentar)
                      </option>
                      <option value="viewer">Viewer (Hanya Baca)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-secondary font-medium">
                      Masa Berlaku
                    </span>
                    <select
                      value={expiresInHours}
                      onChange={(e) => setExpiresInHours(Number(e.target.value))}
                      className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs text-main focus:border-accent focus:outline-none"
                    >
                      <option value={24}>24 Jam</option>
                      <option value={24 * 7}>7 Hari</option>
                      <option value={24 * 30}>30 Hari</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-secondary font-medium">
                      Maks. Pengguna
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={maxUses}
                      onChange={(e) => setMaxUses(Number(e.target.value))}
                      className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs text-main focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>

                {inviteRole === "supervisor" && (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                    <strong>Mode Supervisor (PDF Only):</strong> Pembimbing/supervisor yang masuk dengan token <code className="font-mono font-bold">CTS-...</code> hanya akan melihat <strong>hasil PDF terkompilasi</strong> (bukan kode LaTeX sumber) dan dapat langsung <strong>menandai (highlight)</strong> atau <strong>mencoret (strikethrough)</strong> kalimat disertai catatan revisi.
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isGenerating}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition"
                >
                  {isGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5" />
                  )}
                  <span>Generate Kode Token</span>
                </button>
              </form>

              {/* Daftar Token Aktif */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-main flex items-center justify-between">
                  <span>Daftar Kode Token ({tokens.length})</span>
                  {isLoading && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                  )}
                </h3>

                {tokens.length === 0 ? (
                  <p className="rounded-xl border border-subtle bg-panel/40 p-3 text-xs text-muted italic">
                    Belum ada kode token undangan untuk proyek ini.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {tokens.map((tok) => {
                      const isExpired =
                        new Date(tok.expiresAt).getTime() < Date.now();
                      const isExhausted = tok.usedCount >= tok.maxUses;
                      const isInactive = tok.revoked || isExpired || isExhausted;

                      return (
                        <div
                          key={tok.id}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5 text-xs ${
                            isInactive
                              ? "border-subtle bg-panel/30 opacity-60"
                              : "border-subtle bg-surface"
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <code className="rounded bg-panel px-2 py-0.5 font-mono text-xs font-bold text-accent tracking-wider">
                                {tok.token}
                              </code>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                  tok.role === "supervisor"
                                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                    : "bg-accent/15 text-accent"
                                }`}
                              >
                                {tok.role === "supervisor"
                                  ? "Supervisor (PDF)"
                                  : tok.role}
                              </span>
                              {tok.revoked && (
                                <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-600">
                                  Dicabut
                                </span>
                              )}
                              {!tok.revoked && isExpired && (
                                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600">
                                  Kedaluwarsa
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-muted">
                              Dipakai {tok.usedCount}/{tok.maxUses} • Berlaku s/d{" "}
                              {new Date(tok.expiresAt).toLocaleDateString("id-ID", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })}
                            </p>
                          </div>

                          <div className="flex items-center gap-1">
                            {!isInactive && (
                              <button
                                type="button"
                                onClick={() => handleCopyToken(tok)}
                                className="inline-flex items-center gap-1 rounded-md border border-subtle bg-panel px-2 py-1 text-[11px] font-medium text-main hover:bg-hover transition"
                              >
                                {copiedTokenId === tok.id ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-500" />
                                    <span>Disalin</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Salin</span>
                                  </>
                                )}
                              </button>
                            )}
                            {!tok.revoked && (
                              <button
                                type="button"
                                onClick={() => handleRevokeToken(tok.id)}
                                title="Cabut token ini"
                                className="rounded-md p-1.5 text-muted hover:bg-rose-500/10 hover:text-rose-600 transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Daftar Anggota Kolaborator */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-main">
                  Anggota Kolaborator ({members.length})
                </h3>
                {members.length === 0 ? (
                  <p className="rounded-xl border border-subtle bg-panel/40 p-3 text-xs text-muted italic">
                    Belum ada kolaborator yang bergabung. Bagikan kode token di
                    atas agar rekan tim bisa bergabung.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {members.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-subtle bg-surface px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-main">
                            <Shield className="w-3.5 h-3.5 text-accent shrink-0" />
                            <span className="truncate">{m.displayName}</span>
                            {m.email && (
                              <span className="text-[11px] font-normal text-muted truncate">
                                ({m.email})
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-muted">
                            Bergabung{" "}
                            {new Date(m.joinedAt).toLocaleString("id-ID")}
                            {m.joinedViaToken
                              ? ` • Token: ${m.joinedViaToken}`
                              : ""}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <select
                            value={m.role}
                            onChange={(e) =>
                              handleChangeMemberRole(
                                m.id,
                                e.target.value as CollaboratorRole
                              )
                            }
                            className="rounded border border-subtle bg-panel px-2 py-1 text-[11px] text-main focus:border-accent focus:outline-none"
                          >
                            <option value="editor">Editor</option>
                            <option value="supervisor">Supervisor (PDF)</option>
                            <option value="viewer">Viewer</option>
                            <option value="owner">Owner</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(m.id)}
                            title="Hapus kolaborator"
                            className="rounded p-1 text-muted hover:bg-rose-500/10 hover:text-rose-600 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Tab Gabung dengan Kode Token */
            <form onSubmit={handleJoinSubmit} className="space-y-4">
              <div className="rounded-xl border border-accent/30 bg-active/20 p-3.5 text-xs text-secondary leading-relaxed">
                Masukkan <strong>kode token undangan</strong> (contoh:{" "}
                <code className="font-mono text-accent font-semibold">
                  CT-8F4K-92XA
                </code>{" "}
                untuk Editor/Viewer atau{" "}
                <code className="font-mono text-amber-600 dark:text-amber-400 font-semibold">
                  CTS-8F4K-92XA
                </code>{" "}
                untuk Supervisor Review PDF).
              </div>

              <div className="space-y-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-main">
                    Kode Token Undangan *
                  </span>
                  <input
                    type="text"
                    required
                    value={joinTokenInput}
                    onChange={(e) =>
                      setJoinTokenInput(e.target.value.toUpperCase())
                    }
                    placeholder="CT-XXXX-XXXX"
                    className="w-full rounded-lg border border-subtle bg-app px-3 py-2 text-sm font-mono font-bold tracking-widest text-main placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-main">
                    Nama Tampilan Anda *
                  </span>
                  <input
                    type="text"
                    required
                    value={joinDisplayName}
                    onChange={(e) => setJoinDisplayName(e.target.value)}
                    placeholder="Contoh: Dr. Budi Santoso"
                    className="w-full rounded-lg border border-subtle bg-app px-3 py-2 text-xs text-main placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-main">
                    Email (Opsional)
                  </span>
                  <input
                    type="email"
                    value={joinEmail}
                    onChange={(e) => setJoinEmail(e.target.value)}
                    placeholder="nama@universitas.ac.id"
                    className="w-full rounded-lg border border-subtle bg-app px-3 py-2 text-xs text-main placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={isJoining || !joinTokenInput.trim()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition"
              >
                {isJoining ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                <span>Gabung ke Proyek Sekarang</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

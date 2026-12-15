"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  FileCode2,
  FileText,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { ChangeLogAction, ProjectChangeLog } from "@/types/project";

interface ChangeLogModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
  onRestoreSnapshot: (fileId: string, fileName: string, content: string) => void;
}

type LogFilter = "all" | "edit" | "files" | "collab" | "compile";

const ACTION_LABELS: Record<
  ChangeLogAction,
  { label: string; colorClass: string }
> = {
  edit_file: {
    label: "Edit Kode",
    colorClass: "bg-accent/15 text-accent",
  },
  create_file: {
    label: "File Baru",
    colorClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  rename_file: {
    label: "Ganti Nama",
    colorClass: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  delete_file: {
    label: "Hapus File",
    colorClass: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  },
  upload_pdf: {
    label: "PDF Referensi",
    colorClass: "bg-cite-bg text-cite",
  },
  delete_pdf: {
    label: "Hapus PDF",
    colorClass: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  },
  join_collaborator: {
    label: "Kolaborator",
    colorClass: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
  },
  revoke_token: {
    label: "Cabut Token",
    colorClass: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  restore_version: {
    label: "Pulihkan Versi",
    colorClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  compile: {
    label: "Compile PDF",
    colorClass: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  },
};

export default function ChangeLogModal({
  isOpen,
  onClose,
  projectId,
  projectName,
  onRestoreSnapshot,
}: ChangeLogModalProps) {
  const [logs, setLogs] = useState<ProjectChangeLog[]>([]);
  const [storageMode, setStorageMode] = useState<"local" | "supabase">("local");
  const [isLoading, setIsLoading] = useState(false);
  const [filter, setFilter] = useState<LogFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedLogIds, setExpandedLogIds] = useState<Set<string>>(new Set());

  const fetchLogs = useCallback(async () => {
    if (!projectId) return;
    setIsLoading(true);
    try {
      const res = await fetch(
        `/api/projects/changelog?projectId=${encodeURIComponent(
          projectId
        )}&limit=150`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs ?? []);
        if (data.storageMode) setStorageMode(data.storageMode);
      }
    } finally {
      setIsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (isOpen) {
      fetchLogs();
    }
  }, [isOpen, fetchLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (filter === "edit" && log.action !== "edit_file" && log.action !== "restore_version") {
        return false;
      }
      if (
        filter === "files" &&
        !["create_file", "rename_file", "delete_file", "upload_pdf", "delete_pdf"].includes(
          log.action
        )
      ) {
        return false;
      }
      if (
        filter === "collab" &&
        !["join_collaborator", "revoke_token"].includes(log.action)
      ) {
        return false;
      }
      if (filter === "compile" && log.action !== "compile") {
        return false;
      }

      if (!q) return true;
      return (
        log.summary.toLowerCase().includes(q) ||
        log.actorName.toLowerCase().includes(q) ||
        (log.fileName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [logs, filter, searchQuery]);

  if (!isOpen) return null;

  const toggleExpand = (id: string) => {
    setExpandedLogIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-subtle bg-surface text-main shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-subtle bg-panel px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 text-accent">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-main">
                Log Perubahan &amp; Riwayat Versi — {projectName}
              </h2>
              <p className="text-[11px] text-muted">
                Mencatat setiap revisi kode, aktivitas kolaborator, dan pemulihan versi •{" "}
                <span className="font-mono text-accent font-semibold">
                  {storageMode === "supabase" ? "Supabase Cloud" : "Lokal"}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchLogs}
              title="Segarkan log perubahan"
              className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-main transition"
            >
              <RefreshCw
                className={`w-4 h-4 ${isLoading ? "animate-spin text-accent" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-main transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-panel/50 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: "all", label: "Semua" },
                { id: "edit", label: "Edit Kode" },
                { id: "files", label: "File & PDF" },
                { id: "collab", label: "Kolaborator" },
                { id: "compile", label: "Compile" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  filter === tab.id
                    ? "bg-accent text-white"
                    : "border border-subtle bg-surface text-secondary hover:text-main"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari penulis atau file..."
              className="rounded-lg border border-subtle bg-surface pl-8 pr-3 py-1 text-xs text-main placeholder:text-muted focus:border-accent focus:outline-none w-48"
            />
          </div>
        </div>

        {/* Timeline List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {isLoading && logs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2 text-xs text-muted">
              <Loader2 className="w-5 h-5 animate-spin text-accent" />
              <span>Memuat riwayat perubahan...</span>
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-muted space-y-1">
              <History className="w-8 h-8 opacity-40 mb-1" />
              <p className="font-semibold text-main">
                Belum ada catatan perubahan
              </p>
              <p className="max-w-sm">
                Setiap kali Anda atau kolaborator mengedit naskah, menambah file,
                mengunggah PDF, atau melakukan compile, aktivitasnya akan tercatat
                di sini secara otomatis.
              </p>
            </div>
          ) : (
            filteredLogs.map((log) => {
              const meta = ACTION_LABELS[log.action] ?? {
                label: log.action,
                colorClass: "bg-panel text-secondary",
              };
              const hasDiff = Boolean(log.diffPatch);
              const isExpanded = expandedLogIds.has(log.id);

              return (
                <div
                  key={log.id}
                  className="rounded-xl border border-subtle bg-surface p-3 space-y-2 hover:border-accent/40 transition"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.colorClass}`}
                        >
                          {log.action === "join_collaborator" ? (
                            <Users className="w-3 h-3" />
                          ) : log.action === "upload_pdf" ? (
                            <FileText className="w-3 h-3" />
                          ) : log.action === "compile" ? (
                            <Sparkles className="w-3 h-3" />
                          ) : (
                            <FileCode2 className="w-3 h-3" />
                          )}
                          {meta.label}
                        </span>

                        <span className="text-xs font-bold text-main">
                          {log.actorName}
                        </span>

                        {log.fileName && (
                          <code className="rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] text-secondary">
                            {log.fileName}
                          </code>
                        )}

                        {(log.addedLines > 0 || log.removedLines > 0) && (
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold">
                            {log.addedLines > 0 && (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                +{log.addedLines}
                              </span>
                            )}
                            {log.removedLines > 0 && (
                              <span className="text-rose-600 dark:text-rose-400">
                                -{log.removedLines}
                              </span>
                            )}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-secondary">{log.summary}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="inline-flex items-center gap-1 text-[10px] text-muted">
                        <Clock className="w-3 h-3" />
                        {new Date(log.createdAt).toLocaleString("id-ID", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  </div>

                  {/* Aksi Diff & Restore */}
                  {(hasDiff || (log.contentSnapshot && log.fileId && log.fileName)) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-subtle/60">
                      {hasDiff && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(log.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isExpanded
                              ? "Sembunyikan Diff Perubahan"
                              : "Lihat Detail Diff"}
                          </span>
                        </button>
                      )}

                      {log.contentSnapshot && log.fileId && log.fileName && (
                        <button
                          type="button"
                          onClick={() => {
                            onRestoreSnapshot(
                              log.fileId!,
                              log.fileName!,
                              log.contentSnapshot!
                            );
                            onClose();
                          }}
                          className="ml-auto inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 transition"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Pulihkan Versi Ini</span>
                        </button>
                      )}
                    </div>
                  )}

                  {isExpanded && log.diffPatch && (
                    <pre className="max-h-56 overflow-auto rounded-lg border border-subtle bg-app p-2.5 font-mono text-[11px] leading-relaxed">
                      {log.diffPatch.split("\n").map((line, idx) => (
                        <div
                          key={idx}
                          className={
                            line.startsWith("+")
                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-1"
                              : line.startsWith("-")
                              ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 px-1"
                              : "text-muted px-1"
                          }
                        >
                          {line}
                        </div>
                      ))}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

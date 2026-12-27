"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronRight,
  Download,
  FileJson,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  FolderUp,
  HardDrive,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { ProjectSummary } from "@/types/project";

interface ProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: ProjectSummary[];
  activeProjectId: string;
  onOpenProject: (projectId: string) => void;
  onOpenDiskProject: (folderPath: string) => Promise<void>;
  onCreateNewProject: (projectName: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onImportLocalFolder: (files: FileList) => void;
  onExportProjectJson: () => void | Promise<void>;
  onImportProjectJson: (file: File) => void;
}

export default function ProjectModal({
  isOpen,
  onClose,
  projects,
  activeProjectId,
  onOpenProject,
  onOpenDiskProject,
  onCreateNewProject,
  onRenameProject,
  onDeleteProject,
  onImportLocalFolder,
  onExportProjectJson,
  onImportProjectJson,
}: ProjectModalProps) {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const el = folderInputRef.current as
      | (HTMLInputElement & { webkitdirectory?: boolean; directory?: boolean })
      | null;
    if (el) {
      el.webkitdirectory = true;
      el.directory = true;
      el.setAttribute("webkitdirectory", "");
      el.setAttribute("directory", "");
    }
  }, [isOpen]);

  const [activeTab, setActiveTab] = useState<"list" | "disk">("list");
  const [newProjectName, setNewProjectName] = useState("");
  const [showNewForm, setShowNewForm] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // State untuk Disk Folder Browser
  const [diskPath, setDiskPath] = useState<string>("");
  const [subdirs, setSubdirs] = useState<{ name: string; fullPath: string }[]>(
    []
  );
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [shortcuts, setShortcuts] = useState<{ label: string; path: string }[]>(
    []
  );
  const [isLoadingDir, setIsLoadingDir] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const [isPermBlocked, setIsPermBlocked] = useState(false);
  const [isOpeningDisk, setIsOpeningDisk] = useState(false);

  // Load awal saat membuka tab disk
  const loadDirectory = async (targetPath?: string) => {
    setIsLoadingDir(true);
    setDirError(null);
    setIsPermBlocked(false);
    try {
      const q = targetPath ? `?path=${encodeURIComponent(targetPath)}` : "";
      const res = await fetch(`/api/workspace/browse-folders${q}`);
      const data = await res.json();
      if (!res.ok) {
        if (data.parentPath) setParentDir(data.parentPath);
        setIsPermBlocked(!!data.isPermissionBlocked);
        throw new Error(data.error ?? "Gagal membaca direktori.");
      }
      setIsPermBlocked(false);
      setDiskPath(data.currentPath);
      setParentDir(data.parentPath);
      setSubdirs(data.subdirectories || []);
      if (data.suggestedShortcuts) {
        setShortcuts(data.suggestedShortcuts);
      }
    } catch (err) {
      setDirError(err instanceof Error ? err.message : "Gagal memuat folder.");
    } finally {
      setIsLoadingDir(false);
    }
  };

  useEffect(() => {
    if (isOpen && activeTab === "disk" && !diskPath) {
      loadDirectory();
    }
  }, [isOpen, activeTab, diskPath]);

  if (!isOpen) return null;

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newProjectName.trim();
    if (!cleaned) return;
    onCreateNewProject(cleaned);
    setNewProjectName("");
    setShowNewForm(false);
    onClose();
  };

  const handleConfirmOpenDisk = async () => {
    if (!diskPath.trim()) return;
    setIsOpeningDisk(true);
    setDirError(null);
    try {
      await onOpenDiskProject(diskPath.trim());
      onClose();
    } catch (err) {
      setDirError(
        err instanceof Error ? err.message : "Gagal membuka proyek disk."
      );
    } finally {
      setIsOpeningDisk(false);
    }
  };

  const isCloudMode = process.env.NEXT_PUBLIC_APP_MODE === "cloud";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      {/* Hidden inputs mounted globally inside modal so refs work from EVERY tab */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory is standard across Chromium/Safari/Firefox
        webkitdirectory=""
        directory=""
        className="sr-only"
        onClick={(e) => {
          e.currentTarget.value = "";
        }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportLocalFolder(e.target.files);
            e.target.value = "";
            onClose();
          }
        }}
      />
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onImportProjectJson(file);
            e.target.value = "";
            onClose();
          }
        }}
      />

      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-subtle bg-surface text-main shadow-2xl">
        {/* Header Modal */}
        <div className="flex items-center justify-between border-b border-subtle bg-panel px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4.5 h-4.5 text-accent" />
            <h2 className="text-sm font-bold text-main">
              Kelola &amp; Buka Proyek LaTeX
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-muted hover:bg-hover hover:text-main transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Switcher: Daftar Proyek vs Buka Folder Disk */}
        <div className="flex border-b border-subtle bg-panel/60 px-4 pt-1 gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("list")}
            className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
              activeTab === "list"
                ? "border-accent text-accent"
                : "border-transparent text-secondary hover:text-main"
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Daftar Proyek Tersimpan ({projects.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("disk");
              if (!diskPath) loadDirectory();
            }}
            className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
              activeTab === "disk"
                ? "border-accent text-accent"
                : "border-transparent text-secondary hover:text-main"
            }`}
          >
            <FolderSearch className="w-3.5 h-3.5" />
            <span>Buka Folder Proyek di Komputer (Sinkron Disk)</span>
          </button>
        </div>

        {activeTab === "disk" ? (
          /* TAB BUKA FOLDER DISK (SINKRONISASI 2 ARAH) */
          <div className="flex flex-1 flex-col overflow-hidden p-5 space-y-4">
            <div className="rounded-xl border border-accent/30 bg-active/30 p-3 text-xs space-y-1">
              <div className="font-semibold text-accent flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Sinkronisasi Otomatis dengan Folder Asal di Komputer</span>
              </div>
              <p className="text-[11px] text-secondary leading-relaxed">
                Pilih folder proyek Anda di disk. Semua file (
                <code>.tex</code>, <code>.bib</code>, gambar, dll.) dibaca
                langsung dari folder tersebut. Setiap perubahan yang Anda ketik
                atau buat di editor akan <strong>langsung tersinkron (disimpan)</strong>{" "}
                kembali ke file aslinya di folder komputer Anda.
              </p>
            </div>

            {/* Input Path & Pintas Cepat */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-main flex items-center justify-between">
                <span>Path Folder Proyek di Komputer:</span>
                {isLoadingDir && (
                  <span className="text-[11px] text-accent flex items-center gap-1 font-normal">
                    <Loader2 className="w-3 h-3 animate-spin" /> Membaca...
                  </span>
                )}
              </label>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={diskPath}
                  onChange={(e) => setDiskPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      loadDirectory(diskPath);
                    }
                  }}
                  placeholder="Contoh: /Users/nama/Documents/my-paper"
                  className="flex-1 rounded-lg border border-subtle bg-app px-3 py-2 text-xs font-mono text-main placeholder:text-muted focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => loadDirectory(diskPath)}
                  disabled={isLoadingDir || !diskPath.trim()}
                  className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-3 py-2 text-xs font-medium text-main hover:bg-hover disabled:opacity-50 transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Jelajahi</span>
                </button>
              </div>

              {/* Pintasan Pintar */}
              {shortcuts.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 pt-1">
                  <span className="text-[10px] text-muted mr-1">Pintas:</span>
                  {shortcuts.map((sc) => (
                    <button
                      key={sc.label}
                      type="button"
                      onClick={() => {
                        setDiskPath(sc.path);
                        loadDirectory(sc.path);
                      }}
                      className="rounded border border-subtle bg-panel px-2 py-0.5 text-[10px] text-secondary hover:border-accent/40 hover:text-accent transition"
                    >
                      📁 {sc.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Opsi Unggulan: Buka Folder via Finder (Solusi Terandal & Anti EPERM) */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-accent/30 bg-accent/10 p-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-semibold text-accent text-xs">
                  <FolderOpen className="w-4 h-4 shrink-0" />
                  <span>Pilih Folder Langsung via Finder macOS</span>
                </div>
                <p className="text-[11px] text-secondary">
                  Bebas dari kendala izin sistem / Sandbox. Memuat semua berkas
                  LaTeX, subfolder, gambar, dan referensi PDF secara instan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-accent-hover shrink-0 transition"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Pilih Folder via Finder</span>
              </button>
            </div>

            {dirError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-400 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-semibold text-main">
                      {isPermBlocked
                        ? "Akses Jelajah Folder Dibatasi Izin Keamanan macOS / Sandbox"
                        : "Kendala Membaca Folder"}
                    </p>
                    <p className="text-[11px] leading-relaxed opacity-90">
                      {dirError}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      folderInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-accent-hover transition"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Buka Folder Ini via Dialog Finder (Bypass EPERM)</span>
                  </button>

                  {parentDir && (
                    <button
                      type="button"
                      onClick={() => {
                        setDiskPath(parentDir);
                        loadDirectory(parentDir);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-main hover:bg-hover transition"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                      <span>Kembali ke Folder Induk</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* File Explorer / Subfolder list */}
            <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-subtle bg-panel/30">
              <div className="flex items-center justify-between border-b border-subtle bg-panel px-3 py-2 text-xs">
                <span className="font-semibold text-main truncate font-mono text-[11px]">
                  📂 {diskPath || "Direktori"}
                </span>
                {parentDir && (
                  <button
                    type="button"
                    onClick={() => {
                      setDiskPath(parentDir);
                      loadDirectory(parentDir);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
                  >
                    <ArrowUp className="w-3 h-3" />
                    <span>Naik satu tingkat</span>
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1 max-h-[220px]">
                {subdirs.length === 0 ? (
                  <p className="p-4 text-center text-xs text-muted">
                    Tidak ada subfolder di dalam folder ini (atau siap dibuka).
                  </p>
                ) : (
                  subdirs.map((dir) => (
                    <button
                      key={dir.fullPath}
                      type="button"
                      onClick={() => {
                        setDiskPath(dir.fullPath);
                        loadDirectory(dir.fullPath);
                      }}
                      className="flex w-full items-center justify-between rounded-lg p-2 text-left text-xs hover:bg-hover transition group"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <Folder className="w-4 h-4 text-accent shrink-0" />
                        <span className="truncate font-medium text-main">
                          {dir.name}
                        </span>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-muted group-hover:text-main" />
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Tombol Konfirmasi Buka Proyek */}
            <div className="flex items-center justify-between pt-2 border-t border-subtle">
              <span className="text-[11px] text-muted truncate max-w-sm font-mono">
                {diskPath}
              </span>
              <button
                type="button"
                disabled={isOpeningDisk || !diskPath.trim()}
                onClick={handleConfirmOpenDisk}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white shadow-md hover:bg-accent-hover disabled:opacity-50 transition"
              >
                {isOpeningDisk ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FolderOpen className="w-4 h-4" />
                )}
                <span>
                  {isOpeningDisk
                    ? "Membuka &amp; Menyinkronkan..."
                    : "Buka &amp; Sinkronkan Proyek Ini"}
                </span>
              </button>
            </div>
          </div>
        ) : (
          /* TAB DAFTAR PROYEK BIASA */
          <>
            {/* Tombol Aksi Cepat: Buka Folder Komputer, Proyek Baru, Buka/Simpan JSON */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-b border-subtle bg-app/70 p-4">
              <button
                type="button"
                onClick={() => {
                  if (isCloudMode) {
                    folderInputRef.current?.click();
                  } else {
                    setActiveTab("disk");
                    if (!diskPath) loadDirectory();
                  }
                }}
                className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-accent/40 bg-accent/15 p-2.5 text-center hover:bg-accent/25 transition"
              >
                <FolderSearch className="w-4 h-4 text-accent" />
                <span className="text-[11px] font-semibold text-main">
                  {isCloudMode ? "Buka Folder Perangkat" : "Buka Folder Disk"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowNewForm((prev) => !prev)}
                className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-subtle bg-surface p-2.5 text-center hover:bg-hover transition"
              >
                <FolderPlus className="w-4 h-4 text-accent" />
                <span className="text-[11px] font-semibold text-main">
                  Proyek Baru
                </span>
              </button>

              <button
                type="button"
                onClick={() => jsonInputRef.current?.click()}
                className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-subtle bg-surface p-2.5 text-center hover:bg-hover transition"
              >
                <FileJson className="w-4 h-4 text-cite" />
                <span className="text-[11px] font-semibold text-main">
                  Impor .json
                </span>
              </button>

              <button
                type="button"
                onClick={onExportProjectJson}
                title="Download seluruh folder proyek (.tex, .bib, gambar, dan folder pdf/) dalam 1 arsip .zip"
                className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-subtle bg-surface p-2.5 text-center hover:bg-hover transition"
              >
                <Download className="w-4 h-4 text-accent" />
                <span className="text-[11px] font-semibold text-main">
                  Backup (.zip)
                </span>
              </button>
            </div>

            {/* Form Buat Proyek Kosong Baru */}
            {showNewForm && (
              <form
                onSubmit={handleCreateSubmit}
                className="flex items-center gap-2 border-b border-subtle bg-panel/60 px-4 py-3"
              >
                <input
                  type="text"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="Nama proyek baru (mis. Jurnal IEEE 2026)..."
                  autoFocus
                  className="flex-1 rounded-lg border border-subtle bg-surface px-3 py-1.5 text-xs text-main focus:border-accent focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover transition"
                >
                  Buat &amp; Buka
                </button>
              </form>
            )}

            {/* Daftar Proyek Tersimpan */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">
                Daftar Proyek Tersimpan ({projects.length})
              </div>

              {projects.map((proj) => {
                const isCurrent = proj.id === activeProjectId;
                const isEditing = editingId === proj.id;
                const isConfirmingDelete = confirmDeleteId === proj.id;

                return (
                  <div
                    key={proj.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 transition ${
                      isCurrent
                        ? "border-accent/60 bg-active/50"
                        : "border-subtle bg-panel/40 hover:bg-hover/60"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && editingName.trim()) {
                                onRenameProject(proj.id, editingName.trim());
                                setEditingId(null);
                              }
                              if (e.key === "Escape") setEditingId(null);
                            }}
                            autoFocus
                            className="w-full rounded border border-accent bg-surface px-2 py-1 text-xs text-main focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (editingName.trim()) {
                                onRenameProject(proj.id, editingName.trim());
                              }
                              setEditingId(null);
                            }}
                            className="p-1 text-accent"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-bold text-main">
                              {proj.name}
                            </span>
                            {isCurrent && (
                              <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold text-white">
                                Sedang Dibuka
                              </span>
                            )}
                            {proj.projectFolderPath && (
                              <span
                                title={`Tersinkron ke folder: ${proj.projectFolderPath}`}
                                className="inline-flex items-center gap-1 rounded bg-accent/15 px-1.5 py-0.2 text-[9px] font-mono font-medium text-accent truncate max-w-[200px]"
                              >
                                📁 {proj.projectFolderPath.split("/").pop()}
                              </span>
                            )}
                          </div>
                          {proj.projectFolderPath && (
                            <p
                              className="text-[10px] text-muted font-mono truncate"
                              title={proj.projectFolderPath}
                            >
                              Path: {proj.projectFolderPath}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="mt-1 flex items-center gap-3 text-[10px] text-muted">
                        <span>{proj.latexCount} file LaTeX</span>
                        <span>•</span>
                        <span>{proj.pdfCount} referensi PDF</span>
                        <span>•</span>
                        <span>
                          {new Date(proj.updatedAt).toLocaleDateString("id-ID", {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {!isCurrent && (
                        <button
                          type="button"
                          onClick={() => {
                            if (proj.projectFolderPath) {
                              onOpenDiskProject(proj.projectFolderPath);
                            } else {
                              onOpenProject(proj.id);
                            }
                            onClose();
                          }}
                          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover transition"
                        >
                          Buka
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(proj.id);
                          setEditingName(proj.name);
                        }}
                        title="Ubah nama proyek"
                        className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-main"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>

                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onDeleteProject(proj.id)}
                            className="rounded bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white"
                          >
                            Ya, Hapus
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded bg-surface border border-subtle px-2 py-1 text-[10px] text-muted"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(proj.id)}
                          title="Hapus proyek"
                          className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

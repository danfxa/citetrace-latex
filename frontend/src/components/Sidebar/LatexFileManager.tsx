"use client";

import React, { useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Pencil,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ProjectFile } from "@/types/project";

interface LatexFileManagerProps {
  latexFiles: ProjectFile[];
  folders: string[];
  activeFileId: string;
  activeCompileTexId: string | null;
  mainDocumentFileId?: string | null;
  onSetMainDocument?: (fileId: string) => void;
  onSelectFile: (file: ProjectFile) => void;
  onUploadLatexFiles: (fileList: FileList, targetFolder?: string) => void;
  onCreateLatexFile: (filename: string, folder?: string) => void;
  onRenameLatexFile: (fileId: string, newName: string) => string | null;
  onDeleteLatexFile: (fileId: string) => void;
  onMoveLatexFile: (fileId: string, targetFolder: string) => void;
  onCreateFolder: (folderName: string) => string | null;
  onRenameFolder: (oldName: string, newName: string) => string | null;
  onDeleteFolder: (folderName: string) => void;
}

const ACCEPTED_PROJECT_FILES =
  ".tex,.bib,.sty,.cls,.bst,.def,.clo,.py,.r,.m,.c,.cpp,.h,.hpp,.java,.js,.ts,.sh,.sql,.csv,.tsv,.dat,.json,.yaml,.yml,.xml,.ipynb,.txt,.md,.png,.jpg,.jpeg,.gif,.webp,.svg,.eps,.pdf,image/*,application/pdf";

const ACCEPTED_MEDIA_ONLY =
  ".png,.jpg,.jpeg,.gif,.webp,.svg,.eps,.pdf,image/*,application/pdf";

export default function LatexFileManager({
  latexFiles,
  folders,
  activeFileId,
  activeCompileTexId,
  mainDocumentFileId,
  onSetMainDocument,
  onSelectFile,
  onUploadLatexFiles,
  onCreateLatexFile,
  onRenameLatexFile,
  onDeleteLatexFile,
  onMoveLatexFile,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: LatexFileManagerProps) {
  const projectInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [uploadTargetFolder, setUploadTargetFolder] = useState<string>("");

  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [newFileFolder, setNewFileFolder] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);

  const [collapsedFolders, setCollapsedFolders] = useState<
    Record<string, boolean>
  >({});
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState("");

  const allFolders = Array.from(
    new Set([
      ...folders,
      ...latexFiles.map((f) => f.folder?.trim()).filter(Boolean),
    ])
  ) as string[];

  const rootFiles = latexFiles.filter((f) => !f.folder?.trim());

  const handleCreateFileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim();
    if (!trimmed) return;

    const normalized =
      trimmed.toLowerCase().endsWith(".tex") ||
      trimmed.toLowerCase().endsWith(".bib")
        ? trimmed
        : `${trimmed}.tex`;

    if (
      latexFiles.some((f) => f.name.toLowerCase() === normalized.toLowerCase())
    ) {
      setCreateError(`File '${normalized}' sudah ada.`);
      return;
    }

    onCreateLatexFile(normalized, newFileFolder || undefined);
    setNewFileName("");
    setCreateError(null);
    setCreatingFile(false);
  };

  const handleCreateFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = onCreateFolder(newFolderName);
    if (err) {
      setFolderError(err);
      return;
    }
    setNewFolderName("");
    setFolderError(null);
    setCreatingFolder(false);
  };

  const commitRenameFile = (file: ProjectFile) => {
    const trimmed = editingName.trim();
    if (!trimmed || trimmed === file.name) {
      setEditingId(null);
      setRenameError(null);
      return;
    }
    const err = onRenameLatexFile(file.id, trimmed);
    if (err) {
      setRenameError(err);
      return;
    }
    setEditingId(null);
    setRenameError(null);
  };

  const commitRenameFolder = (oldFolder: string) => {
    const trimmed = editingFolderName.trim();
    if (!trimmed || trimmed === oldFolder) {
      setEditingFolder(null);
      return;
    }
    const err = onRenameFolder(oldFolder, trimmed);
    if (err) {
      setRenameError(err);
      return;
    }
    setEditingFolder(null);
    setRenameError(null);
  };

  const copyIncludeGraphics = (file: ProjectFile, e: React.MouseEvent) => {
    e.stopPropagation();
    const relPath = file.folder ? `${file.folder}/${file.name}` : file.name;
    const snippet = `\\includegraphics[width=0.8\\textwidth]{${relPath}}`;
    navigator.clipboard?.writeText(snippet).catch(() => {});
    setCopiedId(file.id);
    setTimeout(() => setCopiedId((prev) => (prev === file.id ? null : prev)), 1500);
  };

  const renderFileIcon = (kind: ProjectFile["kind"]) => {
    if (kind === "image") {
      return <ImageIcon className="w-3.5 h-3.5 shrink-0 text-emerald-600" />;
    }
    if (kind === "asset-pdf") {
      return <FileText className="w-3.5 h-3.5 shrink-0 text-rose-500" />;
    }
    if (kind === "bib") {
      return <BookOpen className="w-3.5 h-3.5 shrink-0 text-cite" />;
    }
    return <FileCode2 className="w-3.5 h-3.5 shrink-0 text-accent" />;
  };

  const renderFileItem = (file: ProjectFile, indented = false) => {
    const isActive = file.id === activeFileId;
    const isCompileTarget =
      file.kind === "tex" && file.id === activeCompileTexId;
    const isMainDoc = file.kind === "tex" && file.id === mainDocumentFileId;
    const isEditing = editingId === file.id;
    const isConfirmingDelete = confirmDeleteId === file.id;
    const isMediaAsset = file.kind === "image" || file.kind === "asset-pdf";

    return (
      <li
        key={file.id}
        draggable={!isEditing && !isConfirmingDelete}
        onDragStart={(e) => {
          e.dataTransfer.setData("application/x-citetrace-latex-id", file.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        className={`group rounded-md border transition ${
          indented ? "ml-3" : ""
        } ${
          isActive
            ? "bg-[#1e7a44] border-[#27b863]/40 text-white shadow-2xs"
            : "border-transparent hover:bg-hover"
        }`}
      >
        {isEditing ? (
          <div className="flex items-center gap-1 px-2 py-1.5">
            <input
              type="text"
              value={editingName}
              onChange={(e) => setEditingName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRenameFile(file);
                if (e.key === "Escape") {
                  setEditingId(null);
                  setRenameError(null);
                }
              }}
              autoFocus
              className="w-full rounded bg-surface border border-accent px-1.5 py-0.5 text-xs font-mono text-main focus:outline-none"
            />
            <button
              type="button"
              onClick={() => commitRenameFile(file)}
              className="p-1 rounded text-accent hover:bg-hover"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setRenameError(null);
              }}
              className="p-1 rounded text-muted hover:bg-hover"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : isConfirmingDelete ? (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-rose-500/10 rounded-md">
            <span className="text-[11px] text-rose-600 truncate">
              Hapus <strong>{file.name}</strong>?
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onDeleteLatexFile(file.id);
                  setConfirmDeleteId(null);
                }}
                className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
              >
                Hapus
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="rounded bg-surface border border-subtle px-2 py-0.5 text-[10px] text-secondary hover:bg-hover"
              >
                Batal
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-1 px-2 py-1.5">
            <button
              type="button"
              onClick={() => onSelectFile(file)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditingId(file.id);
                setEditingName(file.name);
              }}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
            >
              {renderFileIcon(file.kind)}
              <span
                className={`truncate ${
                  isActive ? "text-white font-semibold" : "text-secondary"
                }`}
              >
                {file.name}
              </span>
              {isMainDoc && (
                <span
                  title="Dokumen Utama (Main Document) - Dokumen acuan untuk kompilasi PDF"
                  className="shrink-0 inline-flex items-center gap-0.5 rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[9px] font-bold text-amber-600 dark:text-amber-400"
                >
                  <Star className="w-2.5 h-2.5 fill-current text-amber-500" />
                  Main
                </span>
              )}
              {isCompileTarget && !isMainDoc && (
                <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-semibold text-accent">
                  Aktif
                </span>
              )}
            </button>

            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              {file.kind === "tex" && onSetMainDocument && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetMainDocument(file.id);
                  }}
                  title={
                    isMainDoc
                      ? "Dokumen ini saat ini disetel sebagai Dokumen Utama (Main Document)"
                      : `Jadikan ${file.name} sebagai Dokumen Utama (Main Document)`
                  }
                  className={`p-1 rounded transition ${
                    isMainDoc
                      ? "text-amber-500 hover:bg-surface"
                      : "text-muted hover:text-amber-500 hover:bg-surface"
                  }`}
                >
                  <Star
                    className={`w-3 h-3 ${
                      isMainDoc ? "fill-current text-amber-500" : ""
                    }`}
                  />
                </button>
              )}

              {isMediaAsset && (
                <button
                  type="button"
                  onClick={(e) => copyIncludeGraphics(file, e)}
                  title="Salin kode \includegraphics{...}"
                  className="p-1 rounded text-muted hover:text-accent hover:bg-surface"
                >
                  {copiedId === file.id ? (
                    <Check className="w-3 h-3 text-accent" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              )}

              {allFolders.length > 0 && (
                <div className="relative flex items-center p-1" title="Pindah ke folder">
                  <FolderInput className="w-3 h-3 text-muted pointer-events-none" />
                  <select
                    aria-label="Pindah folder"
                    value={file.folder ?? ""}
                    onChange={(e) => onMoveLatexFile(file.id, e.target.value)}
                    className="absolute inset-0 opacity-0 cursor-pointer"
                  >
                    <option value="">(Root / Tanpa Folder)</option>
                    {allFolders.map((fol) => (
                      <option key={fol} value={fol}>
                        Folder: {fol}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingId(file.id);
                  setEditingName(file.name);
                  setRenameError(null);
                }}
                title={`Ubah nama ${file.name}`}
                className="p-1 rounded text-muted hover:text-main hover:bg-surface"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteId(file.id);
                }}
                title={`Hapus ${file.name}`}
                className="p-1 rounded text-muted hover:text-rose-600 hover:bg-surface"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col bg-panel text-main">
      {/* Toolbar Aksi File, Folder, serta Upload Gambar / PDF */}
      <div className="p-2.5 border-b border-subtle space-y-1.5">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setCreatingFile((prev) => !prev);
              setCreatingFolder(false);
              setCreateError(null);
            }}
            className="flex items-center justify-center gap-1 rounded-md bg-accent px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-accent-hover transition"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            + File .tex
          </button>

          <button
            type="button"
            onClick={() => {
              setCreatingFolder((prev) => !prev);
              setCreatingFile(false);
              setFolderError(null);
            }}
            className="flex items-center justify-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-main hover:bg-hover transition"
          >
            <FolderPlus className="w-3.5 h-3.5 text-accent" />
            + Folder
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setUploadTargetFolder("");
              projectInputRef.current?.click();
            }}
            title="Upload file .tex, .bib, .sty, .cls, gambar, atau PDF"
            className="flex items-center justify-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-main hover:bg-hover transition"
          >
            <Upload className="w-3.5 h-3.5 text-accent" />
            Upload .tex/.bib
          </button>

          <button
            type="button"
            onClick={() => {
              setUploadTargetFolder("");
              mediaInputRef.current?.click();
            }}
            title="Upload gambar (.png, .jpg, .svg, .eps) atau lampiran .pdf untuk naskah"
            className="flex items-center justify-center gap-1 rounded-md border border-accent/35 bg-active/70 px-2 py-1.5 text-[11px] font-semibold text-accent hover:bg-active transition"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            Gambar / PDF
          </button>
        </div>

        {/* Input semua berkas proyek (.tex, .bib, gambar, pdf) */}
        <input
          ref={projectInputRef}
          type="file"
          multiple
          accept={ACCEPTED_PROJECT_FILES}
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onUploadLatexFiles(
                e.target.files,
                uploadTargetFolder || undefined
              );
              e.target.value = "";
            }
          }}
        />

        {/* Input khusus Gambar & Aset PDF */}
        <input
          ref={mediaInputRef}
          type="file"
          multiple
          accept={ACCEPTED_MEDIA_ONLY}
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onUploadLatexFiles(
                e.target.files,
                uploadTargetFolder || undefined
              );
              e.target.value = "";
            }
          }}
        />

        {/* Form Buat File Baru */}
        {creatingFile && (
          <form
            onSubmit={handleCreateFileSubmit}
            className="rounded-md border border-subtle bg-surface p-2 space-y-1.5"
          >
            <input
              type="text"
              value={newFileName}
              onChange={(e) => {
                setNewFileName(e.target.value);
                setCreateError(null);
              }}
              placeholder="Nama file (mis. bab1.tex)"
              autoFocus
              className="w-full rounded bg-app border border-subtle px-2 py-1 text-xs text-main focus:outline-none focus:border-accent"
            />
            <div className="flex items-center gap-1.5">
              <select
                value={newFileFolder}
                onChange={(e) => setNewFileFolder(e.target.value)}
                className="flex-1 rounded bg-app border border-subtle px-2 py-1 text-[11px] text-secondary focus:outline-none"
              >
                <option value="">Folder: Root (Utama)</option>
                {allFolders.map((fol) => (
                  <option key={fol} value={fol}>
                    Folder: {fol}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded bg-accent px-2.5 py-1 text-xs font-semibold text-white hover:bg-accent-hover"
              >
                Buat
              </button>
            </div>
            {createError && (
              <p className="text-[11px] text-rose-600">{createError}</p>
            )}
          </form>
        )}

        {/* Form Buat Folder Kategori Baru */}
        {creatingFolder && (
          <form
            onSubmit={handleCreateFolderSubmit}
            className="rounded-md border border-subtle bg-surface p-2 space-y-1.5"
          >
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => {
                  setNewFolderName(e.target.value);
                  setFolderError(null);
                }}
                placeholder="Nama folder (mis. gambar)"
                autoFocus
                className="w-full rounded bg-app border border-subtle px-2 py-1 text-xs text-main focus:outline-none focus:border-accent"
              />
              <button
                type="submit"
                className="rounded bg-accent px-2.5 py-1 text-xs font-semibold text-white hover:bg-accent-hover"
              >
                Simpan
              </button>
            </div>
            {folderError && (
              <p className="text-[11px] text-rose-600">{folderError}</p>
            )}
          </form>
        )}
      </div>

      {/* Daftar Folder & File Proyek */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {renameError && (
          <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-600">
            {renameError}
          </div>
        )}

        {allFolders.map((folderName) => {
          const folderFiles = latexFiles.filter(
            (f) => f.folder?.trim() === folderName
          );
          const isCollapsed = Boolean(collapsedFolders[folderName]);
          const isDragOver = dragOverTarget === `folder:${folderName}`;

          return (
            <div
              key={folderName}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverTarget(`folder:${folderName}`);
              }}
              onDragLeave={() => setDragOverTarget(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverTarget(null);
                const draggedId = e.dataTransfer.getData(
                  "application/x-citetrace-latex-id"
                );
                if (draggedId) {
                  onMoveLatexFile(draggedId, folderName);
                } else if (e.dataTransfer.files?.length) {
                  onUploadLatexFiles(e.dataTransfer.files, folderName);
                }
              }}
              className={`rounded-lg border transition ${
                isDragOver
                  ? "border-accent bg-active/60"
                  : "border-subtle/70 bg-surface/50"
              }`}
            >
              <div className="group flex items-center justify-between px-2 py-1.5">
                {editingFolder === folderName ? (
                  <div className="flex flex-1 items-center gap-1">
                    <input
                      type="text"
                      value={editingFolderName}
                      onChange={(e) => setEditingFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRenameFolder(folderName);
                        if (e.key === "Escape") setEditingFolder(null);
                      }}
                      autoFocus
                      className="w-full rounded bg-surface border border-accent px-1.5 py-0.5 text-xs text-main focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => commitRenameFolder(folderName)}
                      className="p-0.5 text-accent"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedFolders((prev) => ({
                        ...prev,
                        [folderName]: !prev[folderName],
                      }))
                    }
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-main"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-muted shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-muted shrink-0" />
                    )}
                    {isCollapsed ? (
                      <Folder className="w-3.5 h-3.5 text-accent shrink-0" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5 text-accent shrink-0" />
                    )}
                    <span className="truncate">{folderName}</span>
                    <span className="text-[10px] font-normal text-muted">
                      ({folderFiles.length})
                    </span>
                  </button>
                )}

                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    type="button"
                    title={`Upload file / gambar / PDF ke folder ${folderName}`}
                    onClick={() => {
                      setUploadTargetFolder(folderName);
                      projectInputRef.current?.click();
                    }}
                    className="p-1 rounded text-muted hover:text-accent hover:bg-hover"
                  >
                    <Upload className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="Ubah nama folder"
                    onClick={() => {
                      setEditingFolder(folderName);
                      setEditingFolderName(folderName);
                    }}
                    className="p-1 rounded text-muted hover:text-main hover:bg-hover"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="Hapus folder (file dipindah ke Root)"
                    onClick={() => onDeleteFolder(folderName)}
                    className="p-1 rounded text-muted hover:text-rose-600 hover:bg-hover"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {!isCollapsed && (
                <ul className="space-y-0.5 pb-1.5 pr-1.5">
                  {folderFiles.length === 0 ? (
                    <li className="ml-6 py-1 text-[11px] text-muted italic">
                      Folder kosong — seret file/gambar ke sini
                    </li>
                  ) : (
                    folderFiles.map((f) => renderFileItem(f, true))
                  )}
                </ul>
              )}
            </div>
          );
        })}

        {/* Area Root */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverTarget("root");
          }}
          onDragLeave={() => setDragOverTarget(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverTarget(null);
            const draggedId = e.dataTransfer.getData(
              "application/x-citetrace-latex-id"
            );
            if (draggedId) {
              onMoveLatexFile(draggedId, "");
            } else if (e.dataTransfer.files?.length) {
              onUploadLatexFiles(e.dataTransfer.files, undefined);
            }
          }}
          className={`rounded-lg p-1 transition ${
            dragOverTarget === "root" ? "ring-1 ring-accent bg-active/40" : ""
          }`}
        >
          {allFolders.length > 0 && (
            <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
              Root / File Utama ({rootFiles.length})
            </div>
          )}
          <ul className="space-y-0.5">
            {rootFiles.map((f) => renderFileItem(f, false))}
          </ul>
        </div>
      </div>

      <div className="p-2 border-t border-subtle text-[11px] text-muted">
        Mendukung <code>.tex</code>, <code>.bib</code>, gambar (
        <code>.png/.jpg/.svg</code>), &amp; lampiran <code>.pdf</code>.
      </div>
    </div>
  );
}

"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  Filter,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  HardDrive,
  Link2,
  Loader2,
  MapPin,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { CitationOccurrence, ProjectFile } from "@/types/project";
import { BibEntrySummary } from "@/lib/citationParser";
import ScanFolderModal, {
  ScannedPdfResult,
} from "@/components/Sidebar/ScanFolderModal";

interface ReferencePdfManagerProps {
  referencePdfs: ProjectFile[];
  folders: string[];
  pdfFolderPath?: string | null;
  onRescanPdfFolder?: () => void;
  selectedPdfId: string | null;
  bibEntries: BibEntrySummary[];
  citationOccurrences?: Map<string, CitationOccurrence[]>;
  isAutoMatching: boolean;
  autoMatchSummary: string | null;
  onSelectPdf: (pdf: ProjectFile) => void;
  onUploadPdfFiles: (fileList: FileList, targetFolder?: string) => void;
  onConnectScannedPdfs: (
    files: ScannedPdfResult[],
    detectedFolders: string[],
    autoMatchBib: boolean,
    scannedFolderPath?: string
  ) => void;
  onImportBrowserFolder: (
    fileList: FileList,
    preserveCategories: boolean
  ) => Promise<void>;
  onUpdatePdfCitationKey: (fileId: string, citationKey: string) => void;
  onRenamePdfFile: (fileId: string, newName: string) => Promise<string | null>;
  onDeletePdfFile: (fileId: string) => void;
  onMovePdfFile: (fileId: string, targetFolder: string) => void;
  onCreateFolder: (folderName: string) => string | null;
  onRenameFolder: (oldName: string, newName: string) => string | null;
  onDeleteFolder: (folderName: string) => void;
  onRunAutoMatchBib: () => void;
  onJumpToCitation?: (occ: CitationOccurrence) => void;
  onVerifyCitationOccurrence?: (occ: CitationOccurrence) => void;
}

type FilterMode = "all" | "cited" | "uncited" | "linked" | "unlinked";
type ViewMode = "pdfs" | "tracking";

export default function ReferencePdfManager({
  referencePdfs,
  folders,
  pdfFolderPath,
  onRescanPdfFolder,
  selectedPdfId,
  bibEntries,
  citationOccurrences,
  isAutoMatching,
  autoMatchSummary,
  onSelectPdf,
  onUploadPdfFiles,
  onConnectScannedPdfs,
  onImportBrowserFolder,
  onUpdatePdfCitationKey,
  onRenamePdfFile,
  onDeletePdfFile,
  onMovePdfFile,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onRunAutoMatchBib,
  onJumpToCitation,
  onVerifyCitationOccurrence,
}: ReferencePdfManagerProps) {
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const [uploadTargetFolder, setUploadTargetFolder] = useState<string>("");
  const [showScanModal, setShowScanModal] = useState<boolean>(false);

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("pdfs");

  // Tracking expansion state
  const [expandedTrackingPdfId, setExpandedTrackingPdfId] = useState<
    string | null
  >(null);
  const [expandedBibKey, setExpandedBibKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Folder creation & editing state
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);

  const [collapsedFolders, setCollapsedFolders] = useState<
    Record<string, boolean>
  >({});
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState("");

  // Statistics
  const totalPdfs = referencePdfs.length;
  const citedPdfsCount = useMemo(() => {
    return referencePdfs.filter((p) => {
      if (!p.citationKey) return false;
      const occs = citationOccurrences?.get(p.citationKey);
      return occs && occs.length > 0;
    }).length;
  }, [referencePdfs, citationOccurrences]);

  const uncitedPdfsCount = totalPdfs - citedPdfsCount;

  const totalBibCount = bibEntries.length;
  const citedBibCount = useMemo(() => {
    return bibEntries.filter((b) => {
      const occs = citationOccurrences?.get(b.key);
      return occs && occs.length > 0;
    }).length;
  }, [bibEntries, citationOccurrences]);

  // Search & Filter Matching Logic
  const filteredPdfs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return referencePdfs.filter((pdf) => {
      const matchedBib = bibEntries.find((b) => b.key === pdf.citationKey);
      const occs = pdf.citationKey
        ? citationOccurrences?.get(pdf.citationKey) ?? []
        : [];
      const isCited = occs.length > 0;
      const isLinked = Boolean(pdf.citationKey && pdf.citationKey.trim());

      // Filter Mode Check
      if (filterMode === "cited" && !isCited) return false;
      if (filterMode === "uncited" && isCited) return false;
      if (filterMode === "linked" && !isLinked) return false;
      if (filterMode === "unlinked" && isLinked) return false;

      // Search Query Check
      if (!query) return true;

      if (pdf.name.toLowerCase().includes(query)) return true;
      if (pdf.folder?.toLowerCase().includes(query)) return true;
      if (pdf.localPath?.toLowerCase().includes(query)) return true;
      if (pdf.citationKey?.toLowerCase().includes(query)) return true;

      if (matchedBib) {
        if (matchedBib.title?.toLowerCase().includes(query)) return true;
        if (matchedBib.author?.toLowerCase().includes(query)) return true;
        if (matchedBib.year?.toLowerCase().includes(query)) return true;
        if (matchedBib.doi?.toLowerCase().includes(query)) return true;
      }

      for (const occ of occs) {
        if (occ.sentence.toLowerCase().includes(query)) return true;
        if (occ.fileName.toLowerCase().includes(query)) return true;
      }

      return false;
    });
  }, [referencePdfs, bibEntries, citationOccurrences, searchQuery, filterMode]);

  const filteredBibEntries = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return bibEntries.filter((entry) => {
      const occs = citationOccurrences?.get(entry.key) ?? [];
      const isCited = occs.length > 0;
      const hasPdf = referencePdfs.some((p) => p.citationKey === entry.key);

      if (filterMode === "cited" && !isCited) return false;
      if (filterMode === "uncited" && isCited) return false;
      if (filterMode === "linked" && !hasPdf) return false;
      if (filterMode === "unlinked" && hasPdf) return false;

      if (!query) return true;
      if (entry.key.toLowerCase().includes(query)) return true;
      if (entry.title?.toLowerCase().includes(query)) return true;
      if (entry.author?.toLowerCase().includes(query)) return true;
      if (entry.year?.toLowerCase().includes(query)) return true;
      if (entry.doi?.toLowerCase().includes(query)) return true;

      for (const occ of occs) {
        if (occ.sentence.toLowerCase().includes(query)) return true;
        if (occ.fileName.toLowerCase().includes(query)) return true;
      }

      return false;
    });
  }, [bibEntries, referencePdfs, citationOccurrences, searchQuery, filterMode]);

  const allFolders = Array.from(
    new Set([
      ...folders,
      ...filteredPdfs.map((p) => p.folder?.trim()).filter(Boolean),
    ])
  ) as string[];

  const rootPdfs = filteredPdfs.filter((p) => !p.folder?.trim());

  const handleCopyCite = (key: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    navigator.clipboard?.writeText(`\\cite{${key}}`).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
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

  const commitRename = async (pdf: ProjectFile) => {
    const trimmed = editingName.trim();
    if (!trimmed || trimmed === pdf.name) {
      setEditingId(null);
      setErrorMsg(null);
      return;
    }
    const err = await onRenamePdfFile(pdf.id, trimmed);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setEditingId(null);
    setErrorMsg(null);
  };

  const commitRenameFolder = (oldFolder: string) => {
    const trimmed = editingFolderName.trim();
    if (!trimmed || trimmed === oldFolder) {
      setEditingFolder(null);
      return;
    }
    const err = onRenameFolder(oldFolder, trimmed);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setEditingFolder(null);
    setErrorMsg(null);
  };

  // Render Card PDF
  const renderPdfCard = (pdf: ProjectFile) => {
    const isSelected = pdf.id === selectedPdfId;
    const isEditing = editingId === pdf.id;
    const isConfirmingDelete = confirmDeleteId === pdf.id;
    const matchedBib = bibEntries.find((b) => b.key === pdf.citationKey);
    const occs = pdf.citationKey
      ? citationOccurrences?.get(pdf.citationKey) ?? []
      : [];
    const isTrackingExpanded = expandedTrackingPdfId === pdf.id;

    return (
      <li
        key={pdf.id}
        draggable={!isEditing && !isConfirmingDelete}
        onDragStart={(e) => {
          e.dataTransfer.setData("application/x-citetrace-pdf-id", pdf.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        className={`rounded-lg border p-2.5 transition ${
          isSelected
            ? "border-cite/60 bg-cite-bg"
            : "border-subtle bg-surface hover:border-strong"
        }`}
      >
        {isEditing ? (
          <div className="flex items-center gap-1">
            <input
              type="text"
              value={editingName}
              onChange={(e) => setEditingName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename(pdf);
                if (e.key === "Escape") {
                  setEditingId(null);
                  setErrorMsg(null);
                }
              }}
              autoFocus
              className="w-full rounded bg-app border border-cite px-1.5 py-0.5 text-xs font-mono text-main focus:outline-none"
            />
            <button
              type="button"
              onClick={() => commitRename(pdf)}
              className="p-1 rounded text-accent hover:bg-hover"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setErrorMsg(null);
              }}
              className="p-1 rounded text-muted hover:bg-hover"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : isConfirmingDelete ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-rose-600 truncate">
              Hapus PDF <strong>{pdf.name}</strong>?
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onDeletePdfFile(pdf.id);
                  setConfirmDeleteId(null);
                }}
                className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
              >
                Hapus
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="rounded bg-panel border border-subtle px-2 py-0.5 text-[10px] text-secondary hover:bg-hover"
              >
                Batal
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => onSelectPdf(pdf)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-medium text-main hover:text-cite"
            >
              <FileText className="w-3.5 h-3.5 shrink-0 text-cite" />
              <span className="truncate">{pdf.name}</span>
            </button>

            <div className="flex items-center gap-0.5 shrink-0">
              {allFolders.length > 0 && (
                <div
                  className="relative flex items-center p-1"
                  title="Pindah kategori folder"
                >
                  <FolderInput className="w-3 h-3 text-muted pointer-events-none" />
                  <select
                    aria-label="Pindah kategori folder PDF"
                    value={pdf.folder ?? ""}
                    onChange={(e) => onMovePdfFile(pdf.id, e.target.value)}
                    className="absolute inset-0 opacity-0 cursor-pointer"
                  >
                    <option value="">(Tanpa Kategori)</option>
                    {allFolders.map((fol) => (
                      <option key={fol} value={fol}>
                        Kategori: {fol}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button
                type="button"
                onClick={() => onSelectPdf(pdf)}
                title="Buka di Source PDF Viewer"
                className="p-1 rounded text-muted hover:text-cite hover:bg-hover"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingId(pdf.id);
                  setEditingName(pdf.name);
                  setErrorMsg(null);
                }}
                title="Ubah nama PDF"
                className="p-1 rounded text-muted hover:text-main hover:bg-hover"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(pdf.id)}
                title="Hapus PDF"
                className="p-1 rounded text-muted hover:text-rose-600 hover:bg-hover"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Binding Citation Key Otomatis / Manual */}
        <div className="mt-2 flex items-center gap-1.5">
          <Link2 className="w-3 h-3 shrink-0 text-muted" />
          <input
            type="text"
            list={`bib-keys-${pdf.id}`}
            value={pdf.citationKey ?? ""}
            onChange={(e) => onUpdatePdfCitationKey(pdf.id, e.target.value)}
            placeholder="Hubungkan \cite{key}..."
            className="w-full rounded bg-app border border-subtle px-2 py-0.5 text-[11px] font-mono text-cite placeholder:text-muted focus:outline-none focus:border-cite"
          />
          <datalist id={`bib-keys-${pdf.id}`}>
            {bibEntries.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.title}
              </option>
            ))}
          </datalist>
          {matchedBib ? (
            <span
              title={`Terhubung ke daftar pustaka: ${matchedBib.title ?? matchedBib.key}`}
              className="shrink-0 inline-flex items-center gap-0.5 rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-semibold text-accent"
            >
              <CheckCircle2 className="w-2.5 h-2.5" />
              Bib
            </span>
          ) : pdf.citationKey ? (
            <CheckCircle2
              className="w-3.5 h-3.5 shrink-0 text-accent"
              aria-label="Citation key mapped"
            />
          ) : null}
        </div>

        {matchedBib?.title && (
          <p className="mt-1 truncate text-[10px] text-muted">
            ↳ {matchedBib.title}
          </p>
        )}

        {pdf.localPath && (
          <div
            title={`Terhubung langsung dari disk: ${pdf.localPath}`}
            className="mt-1 flex items-center gap-1 text-[10px] text-muted truncate"
          >
            <HardDrive className="w-3 h-3 text-secondary shrink-0" />
            <span className="truncate">{pdf.localPath}</span>
          </div>
        )}

        {/* Pelacak Sitasi (Tracking): Jumlah Sitasi & Lokasi di Naskah */}
        <div className="mt-2 pt-2 border-t border-subtle/60 flex items-center justify-between gap-1 text-[11px]">
          {pdf.citationKey ? (
            <button
              type="button"
              onClick={() =>
                setExpandedTrackingPdfId(isTrackingExpanded ? null : pdf.id)
              }
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                occs.length > 0
                  ? "bg-accent/15 text-accent hover:bg-accent/25"
                  : "bg-surface border border-subtle text-muted hover:text-secondary"
              }`}
            >
              <MapPin className="w-3 h-3 shrink-0" />
              <span>
                {occs.length > 0
                  ? `✓ ${occs.length}x disitasi di naskah`
                  : "Belum disitasi di teks"}
              </span>
              <ChevronDown
                className={`w-3 h-3 transition-transform ${
                  isTrackingExpanded ? "rotate-180" : ""
                }`}
              />
            </button>
          ) : (
            <span className="text-[10px] text-muted italic">
              Hubungkan \cite&#123;key&#125; untuk melacak teks
            </span>
          )}

          {pdf.citationKey && (
            <button
              type="button"
              onClick={(e) => handleCopyCite(pdf.citationKey!, e)}
              title="Salin perintah \cite{key}"
              className="inline-flex items-center gap-1 text-[10px] text-muted hover:text-accent p-1 rounded"
            >
              {copiedKey === pdf.citationKey ? (
                <>
                  <Check className="w-3 h-3 text-accent" />
                  <span className="text-accent font-semibold">Disalin</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>\cite</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Daftar Detail Lokasi Sitasi di Dokumen LaTeX */}
        {isTrackingExpanded && (
          <div className="mt-2 rounded-lg border border-accent/25 bg-app/80 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold text-secondary uppercase tracking-wider">
              <span>Lokasi Sitasi di Naskah ({occs.length})</span>
            </div>
            {occs.length === 0 ? (
              <p className="text-[11px] text-muted italic py-1 leading-relaxed">
                Kunci sitasi <code>\cite&#123;{pdf.citationKey}&#125;</code>{" "}
                belum dituliskan pada file <code>.tex</code> manapun.
              </p>
            ) : (
              occs.map((occ, idx) => (
                <div
                  key={idx}
                  className="rounded border border-subtle bg-surface p-2 text-[11px] space-y-1.5 hover:border-accent/50 transition"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-main text-[11px] font-mono">
                      📄 {occ.fileName} : Baris {occ.lineNumber}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onJumpToCitation?.(occ)}
                        title="Buka file dan lompat ke baris ini di editor"
                        className="inline-flex items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-accent-hover transition"
                      >
                        <ArrowUpRight className="w-3 h-3" />
                        <span>Buka</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onVerifyCitationOccurrence?.(occ)}
                        title="Verifikasi kalimat ini langsung dengan AI Cek"
                        className="inline-flex items-center gap-1 rounded border border-cite/40 bg-cite-bg px-1.5 py-0.5 text-[10px] font-semibold text-cite hover:opacity-90 transition"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>AI Cek</span>
                      </button>
                    </div>
                  </div>
                  <p className="line-clamp-2 text-[10px] text-secondary italic border-l-2 border-accent/60 pl-1.5">
                    &ldquo;{occ.sentence}&rdquo;
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </li>
    );
  };

  // Render View Pelacak Sitasi Khusus (Tracking Overview)
  const renderTrackingView = () => {
    // List all references that have been cited
    const citedItems: {
      citationKey: string;
      title?: string;
      pdfName?: string;
      occurrences: CitationOccurrence[];
    }[] = [];

    const uncitedItems: {
      citationKey: string;
      title?: string;
      pdfName?: string;
    }[] = [];

    // Collect from PDF mappings and .bib entries
    const allKnownKeys = Array.from(
      new Set([
        ...referencePdfs.map((p) => p.citationKey).filter(Boolean),
        ...bibEntries.map((b) => b.key),
      ])
    ) as string[];

    for (const key of allKnownKeys) {
      const occs = citationOccurrences?.get(key) ?? [];
      const pdf = referencePdfs.find((p) => p.citationKey === key);
      const bib = bibEntries.find((b) => b.key === key);
      const title = bib?.title ?? pdf?.name;

      if (occs.length > 0) {
        citedItems.push({
          citationKey: key,
          title,
          pdfName: pdf?.name,
          occurrences: occs,
        });
      } else {
        uncitedItems.push({
          citationKey: key,
          title,
          pdfName: pdf?.name,
        });
      }
    }

    // Filter by search query if present
    const query = searchQuery.trim().toLowerCase();
    const filteredCited = citedItems.filter((item) => {
      if (!query) return true;
      if (item.citationKey.toLowerCase().includes(query)) return true;
      if (item.title?.toLowerCase().includes(query)) return true;
      if (item.pdfName?.toLowerCase().includes(query)) return true;
      for (const occ of item.occurrences) {
        if (occ.sentence.toLowerCase().includes(query)) return true;
        if (occ.fileName.toLowerCase().includes(query)) return true;
      }
      return false;
    });

    const filteredUncited = uncitedItems.filter((item) => {
      if (!query) return true;
      if (item.citationKey.toLowerCase().includes(query)) return true;
      if (item.title?.toLowerCase().includes(query)) return true;
      if (item.pdfName?.toLowerCase().includes(query)) return true;
      return false;
    });

    return (
      <div className="space-y-4">
        {/* Ringkasan Statistik Sitasi Naskah */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-accent/40 bg-active/40 p-3">
            <span className="text-[10px] font-semibold uppercase text-accent">
              Sudah Disitasi
            </span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl font-bold text-accent">
                {citedItems.length}
              </span>
              <span className="text-[11px] text-secondary">
                dari {allKnownKeys.length} referensi
              </span>
            </div>
            <p className="mt-0.5 text-[10px] text-muted">
              Muncul aktif pada teks naskah .tex
            </p>
          </div>

          <div className="rounded-xl border border-subtle bg-surface p-3">
            <span className="text-[10px] font-semibold uppercase text-muted">
              Belum Disitasi
            </span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl font-bold text-main">
                {uncitedItems.length}
              </span>
              <span className="text-[11px] text-secondary">referensi</span>
            </div>
            <p className="mt-0.5 text-[10px] text-muted">
              Belum memiliki \cite&#123;key&#125; di naskah
            </p>
          </div>
        </div>

        {/* Bagian: Referensi yang Sudah Disitasi */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-main flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-accent" />
              <span>Sudah Disitasi ({filteredCited.length})</span>
            </h3>
          </div>

          {filteredCited.length === 0 ? (
            <p className="text-xs text-muted italic rounded-lg border border-subtle bg-surface p-3">
              Belum ada sitasi yang cocok dengan pencarian.
            </p>
          ) : (
            filteredCited.map((item) => (
              <div
                key={item.citationKey}
                className="rounded-lg border border-subtle bg-surface p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <code className="font-mono text-xs font-bold text-cite">
                        \cite&#123;{item.citationKey}&#125;
                      </code>
                      <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] font-semibold text-accent shrink-0">
                        {item.occurrences.length}x di naskah
                      </span>
                    </div>
                    {item.title && (
                      <p className="text-[11px] text-secondary truncate mt-0.5">
                        {item.title}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => handleCopyCite(item.citationKey, e)}
                    className="p-1 rounded text-muted hover:text-accent"
                    title="Salin \cite{key}"
                  >
                    {copiedKey === item.citationKey ? (
                      <Check className="w-3.5 h-3.5 text-accent" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {/* Occurrence cards */}
                <div className="space-y-1.5 pl-2 border-l-2 border-accent/40">
                  {item.occurrences.map((occ, oIdx) => (
                    <div
                      key={oIdx}
                      className="rounded border border-subtle bg-panel/70 p-2 text-[11px] space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-main text-[11px] font-mono">
                          📄 {occ.fileName} : Baris {occ.lineNumber}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onJumpToCitation?.(occ)}
                            className="inline-flex items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-accent-hover transition"
                          >
                            <ArrowUpRight className="w-3 h-3" />
                            <span>Lompat</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onVerifyCitationOccurrence?.(occ)}
                            className="inline-flex items-center gap-1 rounded border border-cite/40 bg-cite-bg px-1.5 py-0.5 text-[10px] font-semibold text-cite hover:opacity-90 transition"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>AI Cek</span>
                          </button>
                        </div>
                      </div>
                      <p className="text-[10px] text-secondary italic line-clamp-2">
                        &ldquo;{occ.sentence}&rdquo;
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Bagian: Referensi yang Belum Disitasi */}
        <div className="space-y-2 pt-2 border-t border-subtle">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-muted flex items-center gap-1.5">
              <span>Belum Disitasi ({filteredUncited.length})</span>
            </h3>
          </div>

          {filteredUncited.length === 0 ? (
            <p className="text-xs text-muted italic rounded-lg border border-subtle bg-surface p-3">
              Semua referensi telah disitasi di naskah!
            </p>
          ) : (
            filteredUncited.map((item) => (
              <div
                key={item.citationKey}
                className="rounded-lg border border-subtle bg-surface p-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <code className="font-mono text-xs font-semibold text-secondary">
                    \cite&#123;{item.citationKey}&#125;
                  </code>
                  {item.title && (
                    <p className="text-[10px] text-muted truncate mt-0.5">
                      {item.title}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={(e) => handleCopyCite(item.citationKey, e)}
                  className="inline-flex items-center gap-1 rounded bg-panel border border-subtle px-2 py-0.5 text-[10px] text-main hover:border-accent hover:text-accent transition"
                >
                  {copiedKey === item.citationKey ? (
                    <>
                      <Check className="w-3 h-3 text-accent" />
                      <span>Disalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Salin Sitasi</span>
                    </>
                  )}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-panel text-main">
      {/* Switcher Tampilan: [Daftar PDF | Pelacak Sitasi] */}
      <div className="p-2 border-b border-subtle bg-panel">
        <div className="grid grid-cols-2 rounded-lg bg-app p-0.5 border border-subtle gap-0.5">
          <button
            type="button"
            onClick={() => setViewMode("pdfs")}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-semibold transition ${
              viewMode === "pdfs"
                ? "bg-surface text-cite shadow-xs"
                : "text-secondary hover:text-main"
            }`}
          >
            <FileText className="w-3 h-3 shrink-0" />
            <span>PDF ({filteredPdfs.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode("tracking")}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-semibold transition ${
              viewMode === "tracking"
                ? "bg-surface text-accent shadow-xs"
                : "text-secondary hover:text-main"
            }`}
          >
            <MapPin className="w-3 h-3 shrink-0" />
            <span>
              Pelacak Sitasi ({citedPdfsCount}/{totalPdfs})
            </span>
          </button>
        </div>
      </div>

      {/* Bar Pencarian Cepat & Filter */}
      <div className="p-2.5 border-b border-subtle bg-app/40 space-y-2">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari PDF, judul, penulis, kunci \cite..."
            className="w-full rounded-lg border border-subtle bg-surface pl-8 pr-7 py-1.5 text-xs text-main placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2 p-0.5 text-muted hover:text-main"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center gap-1 text-[10px]">
          <span className="text-muted mr-0.5">Filter:</span>
          <button
            type="button"
            onClick={() => setFilterMode("all")}
            className={`rounded-full px-2 py-0.5 font-medium transition ${
              filterMode === "all"
                ? "bg-accent text-white"
                : "bg-surface border border-subtle text-secondary hover:text-main"
            }`}
          >
            Semua
          </button>
          <button
            type="button"
            onClick={() => setFilterMode("cited")}
            className={`rounded-full px-2 py-0.5 font-medium transition ${
              filterMode === "cited"
                ? "bg-accent text-white"
                : "bg-surface border border-subtle text-secondary hover:text-main"
            }`}
          >
            ✓ Disitasi ({citedPdfsCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode("uncited")}
            className={`rounded-full px-2 py-0.5 font-medium transition ${
              filterMode === "uncited"
                ? "bg-accent text-white"
                : "bg-surface border border-subtle text-secondary hover:text-main"
            }`}
          >
            Belum Disitasi ({uncitedPdfsCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode("linked")}
            className={`rounded-full px-2 py-0.5 font-medium transition ${
              filterMode === "linked"
                ? "bg-accent text-white"
                : "bg-surface border border-subtle text-secondary hover:text-main"
            }`}
          >
            Ada .bib
          </button>
        </div>
      </div>

      {/* Toolbar Upload & Hubungkan Folder */}
      <div className="p-2.5 border-b border-subtle space-y-2">
        <input
          ref={pdfInputRef}
          type="file"
          multiple
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onUploadPdfFiles(e.target.files, uploadTargetFolder || undefined);
              e.target.value = "";
            }
          }}
        />

        {pdfFolderPath ? (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-1 text-[11px]">
              <span className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 truncate">
                <HardDrive className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
                <span className="truncate" title={pdfFolderPath}>
                  Folder Disk: {pdfFolderPath.split("/").filter(Boolean).pop()}
                </span>
              </span>
              <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                ● Sinkron Disk
              </span>
            </div>
            <p className="text-[10px] text-secondary font-mono truncate" title={pdfFolderPath}>
              {pdfFolderPath}
            </p>
            <div className="flex items-center gap-1 pt-0.5">
              {onRescanPdfFolder && (
                <button
                  type="button"
                  onClick={onRescanPdfFolder}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-500 transition"
                >
                  <RefreshCw className="w-3 h-3" />
                  Segarkan Folder PDF
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowScanModal(true)}
                className="inline-flex items-center justify-center gap-1 rounded border border-subtle bg-surface px-2 py-1 text-[10px] font-medium text-main hover:bg-hover transition"
              >
                Ganti Folder
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowScanModal(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-white shadow-xs hover:bg-accent-hover transition"
          >
            <FolderSearch className="w-4 h-4" />
            Buka & Sinkronkan Folder PDF (Lokal)
          </button>
        )}

        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => {
              setUploadTargetFolder("");
              pdfInputRef.current?.click();
            }}
            title={
              pdfFolderPath
                ? "Tambah file PDF (langsung tersinkron ke folder disk)"
                : "Tambah file PDF"
            }
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 text-[10px] font-medium text-secondary hover:text-main hover:bg-hover transition"
          >
            <FileText className="w-3 h-3 text-accent" />
            <span>+ Tambah PDF</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCreatingFolder((prev) => !prev);
              setFolderError(null);
            }}
            title={
              pdfFolderPath
                ? "Buat folder sub-kategori di disk"
                : "Buat kategori folder"
            }
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 text-[10px] font-medium text-secondary hover:text-main hover:bg-hover transition"
          >
            <FolderPlus className="w-3 h-3 text-cite" />
            <span>+ Folder Kategori</span>
          </button>

          {!pdfFolderPath && (
            <button
              type="button"
              onClick={() => setShowScanModal(true)}
              className="inline-flex items-center justify-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 text-[10px] font-medium text-secondary hover:text-main hover:bg-hover transition"
            >
              <HardDrive className="w-3 h-3 text-accent" />
              <span>Buka Folder</span>
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={
            isAutoMatching || referencePdfs.length === 0 || bibEntries.length === 0
          }
          onClick={onRunAutoMatchBib}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-cite/40 bg-cite-bg px-2.5 py-1.5 text-[11px] font-semibold text-cite hover:opacity-90 disabled:opacity-50 transition"
        >
          {isAutoMatching ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          {isAutoMatching
            ? "Mencocokkan isi PDF & .bib..."
            : "Cocokkan Otomatis Link PDF & Daftar Pustaka (.bib)"}
        </button>

        {autoMatchSummary && (
          <div className="rounded border border-accent/30 bg-active px-2 py-1 text-[11px] text-accent font-medium">
            {autoMatchSummary}
          </div>
        )}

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
                placeholder="Nama kategori (mis. Jurnal AI)"
                autoFocus
                className="w-full rounded bg-app border border-subtle px-2 py-1 text-xs text-main focus:outline-none focus:border-cite"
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

      {/* Konten Utama Sesuai ViewMode */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
        {errorMsg && (
          <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-600">
            {errorMsg}
          </div>
        )}

        {viewMode === "tracking" ? (
          renderTrackingView()
        ) : (
          /* Tampilan Standar: Folder Kategori & PDF */
          <>
            {allFolders.map((folderName) => {
              const folderPdfs = filteredPdfs.filter(
                (p) => p.folder?.trim() === folderName
              );
              if (folderPdfs.length === 0 && searchQuery) return null;

              const isCollapsed = Boolean(collapsedFolders[folderName]);
              const isDragOver = dragOverTarget === `pdf-folder:${folderName}`;

              return (
                <div
                  key={folderName}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverTarget(`pdf-folder:${folderName}`);
                  }}
                  onDragLeave={() => setDragOverTarget(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverTarget(null);
                    const draggedPdfId = e.dataTransfer.getData(
                      "application/x-citetrace-pdf-id"
                    );
                    if (draggedPdfId) {
                      onMovePdfFile(draggedPdfId, folderName);
                    } else if (e.dataTransfer.files?.length) {
                      onUploadPdfFiles(e.dataTransfer.files, folderName);
                    }
                  }}
                  className={`rounded-lg border p-1.5 transition ${
                    isDragOver
                      ? "border-cite bg-cite-bg"
                      : "border-subtle bg-surface/50"
                  }`}
                >
                  <div className="group flex items-center justify-between px-1 py-1">
                    {editingFolder === folderName ? (
                      <div className="flex flex-1 items-center gap-1">
                        <input
                          type="text"
                          value={editingFolderName}
                          onChange={(e) => setEditingFolderName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter")
                              commitRenameFolder(folderName);
                            if (e.key === "Escape") setEditingFolder(null);
                          }}
                          autoFocus
                          className="w-full rounded bg-surface border border-cite px-1.5 py-0.5 text-xs text-main focus:outline-none"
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
                          <Folder className="w-3.5 h-3.5 text-cite shrink-0" />
                        ) : (
                          <FolderOpen className="w-3.5 h-3.5 text-cite shrink-0" />
                        )}
                        <span className="truncate">{folderName}</span>
                        <span className="text-[10px] font-normal text-muted">
                          ({folderPdfs.length})
                        </span>
                      </button>
                    )}

                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        title={`Upload PDF ke kategori ${folderName}`}
                        onClick={() => {
                          setUploadTargetFolder(folderName);
                          pdfInputRef.current?.click();
                        }}
                        className="p-1 rounded text-muted hover:text-cite hover:bg-hover"
                      >
                        <FileUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Ubah nama kategori"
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
                        title="Hapus kategori (PDF dipindah ke luar folder)"
                        onClick={() => onDeleteFolder(folderName)}
                        className="p-1 rounded text-muted hover:text-rose-600 hover:bg-hover"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <ul className="space-y-1.5 mt-1">
                      {folderPdfs.length === 0 ? (
                        <li className="px-4 py-1.5 text-[11px] text-muted italic">
                          Kategori kosong — seret PDF ke sini
                        </li>
                      ) : (
                        folderPdfs.map((pdf) => renderPdfCard(pdf))
                      )}
                    </ul>
                  )}
                </div>
              );
            })}

            {/* Area PDF Utama / Tanpa Kategori */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverTarget("pdf-root");
              }}
              onDragLeave={() => setDragOverTarget(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverTarget(null);
                const draggedPdfId = e.dataTransfer.getData(
                  "application/x-citetrace-pdf-id"
                );
                if (draggedPdfId) {
                  onMovePdfFile(draggedPdfId, "");
                } else if (e.dataTransfer.files?.length) {
                  onUploadPdfFiles(e.dataTransfer.files, undefined);
                }
              }}
              className={`rounded-lg transition ${
                dragOverTarget === "pdf-root"
                  ? "ring-1 ring-cite bg-cite-bg/40 p-1"
                  : ""
              }`}
            >
              {allFolders.length > 0 && (
                <div className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                  Tanpa Kategori ({rootPdfs.length})
                </div>
              )}

              {filteredPdfs.length === 0 ? (
                <div className="rounded-lg border border-subtle bg-surface p-4 text-xs text-secondary leading-relaxed text-center">
                  {searchQuery ? (
                    <>
                      Tidak ditemukan PDF yang cocok dengan kata kunci &ldquo;
                      <span className="font-semibold text-main">
                        {searchQuery}
                      </span>
                      &rdquo;.
                    </>
                  ) : (
                    <>
                      Belum ada PDF referensi. Unggah artikel{" "}
                      <code className="text-cite font-semibold">.pdf</code> atau
                      klik{" "}
                      <span className="text-accent font-semibold">
                        Baca PDF dari Folder Komputer
                      </span>
                      .
                    </>
                  )}
                </div>
              ) : (
                <ul className="space-y-2">
                  {rootPdfs.map((pdf) => renderPdfCard(pdf))}
                </ul>
              )}
            </div>

            {/* Status Keterhubungan Daftar Pustaka (.bib) & Pelacakan Teks */}
            {filteredBibEntries.length > 0 && (
              <div className="pt-3 border-t border-subtle">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-2 flex items-center justify-between">
                  <span>Daftar Pustaka .bib ({filteredBibEntries.length})</span>
                  <span className="text-[10px] font-normal text-secondary">
                    {citedBibCount} disitasi
                  </span>
                </div>
                <div className="space-y-1.5">
                  {filteredBibEntries.map((entry) => {
                    const linkedPdf = referencePdfs.find(
                      (p) => p.citationKey === entry.key
                    );
                    const occs = citationOccurrences?.get(entry.key) ?? [];
                    const isBibExpanded = expandedBibKey === entry.key;

                    return (
                      <div
                        key={entry.key}
                        className="rounded border border-subtle bg-surface p-2 text-[11px] space-y-1 hover:border-cite/40 transition"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => linkedPdf && onSelectPdf(linkedPdf)}
                            className="font-mono text-cite font-bold truncate text-left hover:underline"
                            title={
                              linkedPdf
                                ? `Buka PDF: ${linkedPdf.name}`
                                : "Belum terhubung ke PDF"
                            }
                          >
                            {entry.key}
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            {occs.length > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedBibKey(
                                    isBibExpanded ? null : entry.key
                                  )
                                }
                                className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] font-semibold text-accent hover:bg-accent/25 transition flex items-center gap-0.5"
                              >
                                <span>{occs.length}x disitasi</span>
                                <ChevronDown
                                  className={`w-2.5 h-2.5 transition-transform ${
                                    isBibExpanded ? "rotate-180" : ""
                                  }`}
                                />
                              </button>
                            ) : (
                              <span className="rounded-full bg-panel px-1.5 py-0.5 text-[9px] text-muted">
                                Belum disitasi
                              </span>
                            )}

                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                                linkedPdf
                                  ? "bg-active text-accent"
                                  : "bg-panel text-muted"
                              }`}
                            >
                              {linkedPdf ? "✓ PDF" : "No PDF"}
                            </span>

                            <button
                              type="button"
                              onClick={(e) => handleCopyCite(entry.key, e)}
                              className="p-0.5 text-muted hover:text-accent"
                              title="Salin \cite{key}"
                            >
                              {copiedKey === entry.key ? (
                                <Check className="w-3 h-3 text-accent" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        </div>

                        {entry.title && (
                          <p className="text-secondary truncate text-[10px]">
                            {entry.title}
                          </p>
                        )}

                        {/* Dropdown lokasi sitasi .bib */}
                        {isBibExpanded && occs.length > 0 && (
                          <div className="mt-1.5 pt-1.5 border-t border-subtle/60 space-y-1">
                            <span className="text-[9px] font-semibold uppercase text-muted">
                              Disitasi di:
                            </span>
                            {occs.map((occ, oIdx) => (
                              <div
                                key={oIdx}
                                className="flex items-center justify-between gap-1 text-[10px] rounded bg-app p-1"
                              >
                                <span className="font-mono text-main truncate">
                                  {occ.fileName} : Baris {occ.lineNumber}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onJumpToCitation?.(occ)}
                                  className="text-accent hover:underline font-semibold text-[9px] shrink-0"
                                >
                                  Lompat
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <ScanFolderModal
        isOpen={showScanModal}
        onClose={() => setShowScanModal(false)}
        onConnectScannedPdfs={onConnectScannedPdfs}
        onImportBrowserFolder={onImportBrowserFolder}
      />
    </div>
  );
}

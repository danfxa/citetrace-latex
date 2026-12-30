"use client";

import React, { useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Columns2,
  Download,
  ExternalLink,
  Eye,
  FileSearch,
  FileText,
  FileUp,
  FolderKanban,
  Loader2,
  Play,
  Presentation,
  RefreshCw,
  Star,
  X,
  Zap,
} from "lucide-react";
import {
  CitationVerifyResponse,
  ProjectFile,
  RightPaneMode,
} from "@/types/project";

const SourcePdfHighlighter = dynamic(
  () => import("@/components/Viewer/SourcePdfHighlighter"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center text-xs text-secondary">
        Menyiapkan penampil PDF...
      </div>
    ),
  }
);

interface PdfPaneProps {
  mode: RightPaneMode;
  onChangeMode: (mode: RightPaneMode) => void;
  splitRatio: number;
  onChangeSplitRatio: (ratio: number) => void;
  isParentResizing: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onMovePaneLeft: () => void;
  onMovePaneRight: () => void;
  compileTargetFile: ProjectFile | null;
  mainDocumentFile?: ProjectFile | null;
  isCompiling: boolean;
  onCompile: () => void;
  onCompileMainDocument?: () => void;
  compiledPdfUrl: string | null;
  compiledFromFileName: string | null;
  compileError: string | null;
  compileNotice?: string | null;
  onClearCompileNotice?: () => void;
  referencePdfs: ProjectFile[];
  selectedPdfId: string | null;
  onSelectPdfId: (pdfId: string) => void;
  onUploadPdfFiles: (fileList: FileList) => void;
  onOpenPdfManager: () => void;
  sourcePdfUrl: string | null;
  sourcePdfName?: string;
  sourcePdfCitationKey?: string | null;
  verification: CitationVerifyResponse | null;
  verificationError: string | null;
  onInsertParaphrase?: (latexText: string, citationKey: string) => void;
  isPresentationFile?: boolean;
  onOpenPresentationMode?: () => void;
  fastCompileMode?: boolean;
  onToggleFastCompileMode?: () => void;
  lastCompileStats?: { ms: number; cached: boolean; fast: boolean } | null;
}

export default function PdfPane({
  mode,
  onChangeMode,
  splitRatio,
  onChangeSplitRatio,
  isParentResizing,
  compileTargetFile,
  mainDocumentFile,
  isCompiling,
  onCompile,
  onCompileMainDocument,
  compiledPdfUrl,
  compiledFromFileName,
  compileError,
  compileNotice,
  onClearCompileNotice,
  referencePdfs,
  selectedPdfId,
  onSelectPdfId,
  onUploadPdfFiles,
  onOpenPdfManager,
  sourcePdfUrl,
  sourcePdfName,
  sourcePdfCitationKey,
  verification,
  verificationError,
  onInsertParaphrase,
  isPresentationFile = false,
  onOpenPresentationMode,
  fastCompileMode = false,
  onToggleFastCompileMode,
  lastCompileStats = null,
}: PdfPaneProps) {
  const quickPdfInputRef = useRef<HTMLInputElement>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [isSplittingVertical, setIsSplittingVertical] = useState(false);
  const [isCompileMenuOpen, setIsCompileMenuOpen] = useState(false);
  const [showLogsDrawer, setShowLogsDrawer] = useState(false);

  const startVerticalDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsSplittingVertical(true);

    const onMouseMove = (moveEvt: MouseEvent) => {
      if (!splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      const rawRatio = ((moveEvt.clientY - rect.top) / rect.height) * 100;
      const clamped = Math.max(20, Math.min(80, rawRatio));
      onChangeSplitRatio(Math.round(clamped));
    };

    const onMouseUp = () => {
      setIsSplittingVertical(false);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const disableIframePointers = isParentResizing || isSplittingVertical;

  const handleTriggerCompile = () => {
    if (mode === "source") {
      onChangeMode("compiled");
    }
    onCompile();
  };

  const issueCount = (compileError ? 1 : 0) + (compileNotice ? 1 : 0);

  const renderCompiledViewer = () => (
    <div className="flex h-full w-full flex-col bg-app">
      {/* Row 2: Overleaf-style PDF Controls Strip */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-subtle bg-surface px-3 text-[11px] text-secondary gap-2">
        <div className="flex items-center gap-2 truncate">
          {compiledFromFileName && compiledPdfUrl ? (
            <span className="truncate font-medium text-main">
              {compiledFromFileName}
            </span>
          ) : compileTargetFile ? (
            <span className="truncate">
              Target:{" "}
              <code className="text-main font-mono font-semibold">
                {compileTargetFile.name}
              </code>
            </span>
          ) : (
            <span>Pilih tab .tex untuk dikompilasi</span>
          )}

          {mainDocumentFile && (
            <span
              title={`Dokumen Utama: ${mainDocumentFile.name}`}
              className="hidden sm:inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[10px] font-medium text-amber-400"
            >
              <Star className="w-2.5 h-2.5 fill-current text-amber-400" />
              <span className="font-mono">{mainDocumentFile.name}</span>
            </span>
          )}

          {lastCompileStats && compiledPdfUrl && (
            <span
              title={
                lastCompileStats.cached
                  ? "Dimuat instan dari cache (tidak ada perubahan kode)"
                  : lastCompileStats.fast
                  ? "Mode Cepat (Draft) — gambar diganti kotak sementara"
                  : "Kompilasi penuh dengan semua gambar & referensi"
              }
              className={`hidden md:inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold shrink-0 ${
                lastCompileStats.fast
                  ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                  : lastCompileStats.cached
                  ? "bg-sky-500/15 text-sky-400 border border-sky-500/30"
                  : "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
              }`}
            >
              {lastCompileStats.fast && <Zap className="w-2.5 h-2.5" />}
              <span>
                {lastCompileStats.cached
                  ? `Cache (${lastCompileStats.ms} ms)`
                  : `${(lastCompileStats.ms / 1000).toFixed(1)} dtk`}
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {compiledPdfUrl && (
            <>
              <a
                href={compiledPdfUrl}
                download={
                  compiledFromFileName
                    ? compiledFromFileName.replace(/\.tex$/i, ".pdf")
                    : "document.pdf"
                }
                title="Unduh PDF hasil kompilasi"
                className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
              >
                <Download className="w-3.5 h-3.5" />
              </a>
              <a
                href={compiledPdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Buka PDF di tab baru"
                className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </>
          )}
        </div>
      </div>

      {/* Collapsible / Automatic Compile Notices & Errors */}
      {(compileNotice || (showLogsDrawer && compileNotice)) && (
        <div className="mx-3 mt-2.5 flex items-start justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-300">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
            <span className="leading-relaxed">{compileNotice}</span>
          </div>
          {onClearCompileNotice && (
            <button
              type="button"
              onClick={onClearCompileNotice}
              title="Tutup pesan"
              className="p-0.5 text-muted hover:text-main"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {compileError && (
        <div className="mx-3 mt-2.5 max-h-56 overflow-y-auto flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
          <div className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
            {compileError}
          </div>
        </div>
      )}

      {compiledPdfUrl ? (
        <iframe
          src={compiledPdfUrl}
          title="Compiled LaTeX PDF"
          className={`h-full w-full flex-1 border-0 bg-white ${
            disableIframePointers ? "pointer-events-none" : ""
          }`}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center bg-[#232b36]/20">
          <div className="rounded-xl border border-subtle bg-panel p-6 max-w-sm shadow-md">
            <Eye className="w-8 h-8 text-[#27b863] mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-main">
              Compiled PDF Preview
            </h3>
            <p className="mt-1.5 text-xs text-secondary leading-relaxed">
              Klik{" "}
              <strong className="text-[#27b863]">Recompile</strong> untuk
              mengompilasi{" "}
              <code className="font-mono text-main font-semibold">
                {compileTargetFile?.name ?? ".tex"}
              </code>{" "}
              dan menampilkan pratinjau dokumen PDF di sini.
            </p>
            <button
              type="button"
              disabled={isCompiling || !compileTargetFile}
              onClick={handleTriggerCompile}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#1f8a4c] hover:bg-[#19733f] px-4 py-2 text-xs font-semibold text-white shadow-xs disabled:opacity-50 transition"
            >
              {isCompiling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{isCompiling ? "Compiling..." : "Recompile"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const renderSourceViewer = () => (
    <div className="flex h-full w-full flex-col bg-app min-h-0">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-subtle bg-surface px-3">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="text-[11px] font-medium text-secondary shrink-0">
            PDF Sumber:
          </span>
          {referencePdfs.length > 0 ? (
            <select
              value={selectedPdfId ?? referencePdfs[0].id}
              onChange={(e) => onSelectPdfId(e.target.value)}
              className="max-w-[210px] truncate rounded bg-panel border border-subtle px-2 py-0.5 text-xs text-main focus:outline-none focus:border-cite"
            >
              {referencePdfs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.folder ? `[${p.folder}] ` : ""}
                  {p.name}
                  {p.citationKey ? ` → ${p.citationKey}` : ""}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-[11px] text-muted italic truncate">
              Belum ada PDF diunggah
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <input
            ref={quickPdfInputRef}
            type="file"
            multiple
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadPdfFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
          <button
            type="button"
            onClick={() => quickPdfInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded bg-cite-bg border border-cite/40 px-2 py-0.5 text-[11px] font-semibold text-cite hover:opacity-90 transition"
          >
            <FileUp className="w-3 h-3" />
            Upload PDF
          </button>
          <button
            type="button"
            onClick={onOpenPdfManager}
            title="Buka panel manajemen Referensi PDF"
            className="inline-flex items-center gap-1 rounded bg-panel border border-subtle px-2 py-0.5 text-[11px] text-main hover:bg-hover transition"
          >
            <FolderKanban className="w-3 h-3 text-cite" />
            Kelola
          </button>
        </div>
      </div>

      {verificationError && (
        <div className="m-3 flex items-start gap-2 rounded-lg border border-cite/40 bg-cite-bg p-3 text-xs text-cite">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{verificationError}</span>
        </div>
      )}

      <div className="flex-1 min-h-0">
        <SourcePdfHighlighter
          pdfUrl={sourcePdfUrl}
          pdfName={sourcePdfName}
          citationKey={sourcePdfCitationKey}
          verification={verification}
          onInsertParaphrase={onInsertParaphrase}
        />
      </div>
    </div>
  );

  return (
    <section className="flex h-full w-full flex-col bg-panel text-main">
      {/* Row 1: Overleaf-Style Top Recompile Action Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-subtle bg-panel px-2.5 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {/* Emerald Overleaf "Recompile v" Split Button */}
          <div className="relative inline-flex items-center rounded-md bg-[#1f8a4c] text-white shadow-2xs shrink-0">
            <button
              type="button"
              onClick={handleTriggerCompile}
              disabled={isCompiling || !compileTargetFile}
              title={
                compileTargetFile
                  ? `Compile ${compileTargetFile.name}`
                  : "Pilih file .tex"
              }
              className="inline-flex items-center gap-1.5 rounded-l-md px-3 py-1 text-xs font-semibold hover:bg-[#19733f] disabled:opacity-50 transition"
            >
              {isCompiling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{isCompiling ? "Compiling..." : "Recompile"}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsCompileMenuOpen((p) => !p)}
              disabled={isCompiling}
              title="Opsi kompilasi"
              className="border-l border-white/20 rounded-r-md px-1.5 py-1 hover:bg-[#19733f] disabled:opacity-50 transition"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {isCompileMenuOpen && (
              <div className="absolute left-0 top-full mt-1 w-52 rounded-lg border border-subtle bg-panel p-1 text-main shadow-xl z-40">
                <button
                  type="button"
                  onClick={() => {
                    setIsCompileMenuOpen(false);
                    handleTriggerCompile();
                  }}
                  className="w-full flex items-center gap-2 rounded px-2.5 py-1.5 text-xs hover:bg-hover text-left"
                >
                  <Play className="w-3.5 h-3.5 text-[#27b863]" />
                  <span className="truncate">
                    Compile{" "}
                    <strong>{compileTargetFile?.name ?? "file aktif"}</strong>
                  </span>
                </button>
                {mainDocumentFile && onCompileMainDocument && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCompileMenuOpen(false);
                      if (mode === "source") onChangeMode("compiled");
                      onCompileMainDocument();
                    }}
                    className="w-full flex items-center gap-2 rounded px-2.5 py-1.5 text-xs hover:bg-hover text-left"
                  >
                    <Star className="w-3.5 h-3.5 text-amber-400 fill-current" />
                    <span className="truncate">
                      Compile Main (<strong>{mainDocumentFile.name}</strong>)
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Fast / Draft Compile Mode Toggle (3-5x faster while typing!) */}
          {onToggleFastCompileMode && (
            <button
              type="button"
              onClick={onToggleFastCompileMode}
              title={
                fastCompileMode
                  ? "Mode Cepat AKTIF (gambar diganti kotak placeholder agar compile 3–5× lebih cepat). Klik untuk kembali ke render penuh."
                  : "Aktifkan Mode Cepat (Draft): lewati render gambar & pass ekstra agar compile 3–5× lebih cepat saat mengetik"
              }
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition shrink-0 ${
                fastCompileMode
                  ? "border-amber-400/60 bg-amber-500/20 text-amber-400 shadow-2xs"
                  : "border-subtle bg-surface text-secondary hover:bg-hover hover:text-main"
              }`}
            >
              <Zap
                className={`w-3 h-3 ${fastCompileMode ? "fill-current" : ""}`}
              />
              <span className="hidden xl:inline">Fast</span>
            </button>
          )}

          {/* Logs / Errors Icon Badge (like Overleaf's red 5 badge next to Recompile) */}
          <button
            type="button"
            onClick={() => setShowLogsDrawer((p) => !p)}
            title={
              compileError
                ? "Ada error kompilasi — klik untuk melihat detail"
                : "Log kompilasi bersih"
            }
            className="relative rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition shrink-0"
          >
            <FileText className="w-4 h-4" />
            {issueCount > 0 && (
              <span
                className={`absolute -top-0.5 -right-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 text-[9px] font-bold text-white ${
                  compileError ? "bg-rose-600" : "bg-amber-500"
                }`}
              >
                {issueCount}
              </span>
            )}
          </button>

          {/* Interactive Full-View Presentation Mode Button for Beamer Decks */}
          {isPresentationFile && onOpenPresentationMode && (
            <button
              type="button"
              onClick={onOpenPresentationMode}
              title="Buka Mode Presentasi Full View & Interaktif (Beamer)"
              className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition shrink-0"
            >
              <Presentation className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Presentasi</span>
            </button>
          )}
        </div>

        {/* Right Compact Mode Switcher: Compiled | Source PDF (AI) | Split */}
        <div className="inline-flex items-center rounded-md bg-app p-0.5 border border-subtle shrink-0 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => onChangeMode("compiled")}
            title="Tampilkan Compiled PDF"
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
              mode === "compiled"
                ? "bg-surface text-main shadow-2xs"
                : "text-secondary hover:text-main"
            }`}
          >
            <Eye className="w-3 h-3 text-[#27b863]" />
            <span className="hidden sm:inline">PDF</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("source")}
            title="Tampilkan PDF Sumber Sitasi (AI Cek)"
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
              mode === "source"
                ? "bg-surface text-cite shadow-2xs"
                : "text-secondary hover:text-main"
            }`}
          >
            <FileSearch className="w-3 h-3" />
            <span className="hidden sm:inline">
              Source ({referencePdfs.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("split")}
            title="Split Atas-Bawah (Compiled + Source PDF)"
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
              mode === "split"
                ? "bg-surface text-main shadow-2xs"
                : "text-secondary hover:text-main"
            }`}
          >
            <Columns2 className="w-3 h-3 rotate-90" />
            <span className="hidden md:inline">Split</span>
          </button>
        </div>
      </div>

      {/* Viewer Body */}
      <div ref={splitContainerRef} className="flex-1 min-h-0 flex flex-col">
        {mode === "compiled" && renderCompiledViewer()}
        {mode === "source" && renderSourceViewer()}
        {mode === "split" && (
          <>
            <div
              style={{ height: `${splitRatio}%` }}
              className="min-h-0 overflow-hidden"
            >
              {renderCompiledViewer()}
            </div>
            <div
              onMouseDown={startVerticalDrag}
              title="Geser untuk mengatur tinggi panel PDF atas & bawah"
              className="group relative flex h-2 shrink-0 cursor-row-resize items-center justify-center bg-panel border-y border-subtle hover:bg-accent/20 transition"
            >
              <div className="h-0.5 w-10 rounded-full bg-strong group-hover:bg-accent" />
            </div>
            <div
              style={{ height: `${100 - splitRatio}%` }}
              className="min-h-0 overflow-hidden flex-1"
            >
              {renderSourceViewer()}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

"use client";

import React, { useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Columns2,
  Eye,
  FileSearch,
  FileUp,
  FolderKanban,
  Loader2,
  Play,
  RefreshCw,
  Star,
  X,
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
  verification: CitationVerifyResponse | null;
  verificationError: string | null;
}

export default function PdfPane({
  mode,
  onChangeMode,
  splitRatio,
  onChangeSplitRatio,
  isParentResizing,
  canMoveLeft,
  canMoveRight,
  onMovePaneLeft,
  onMovePaneRight,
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
  verification,
  verificationError,
}: PdfPaneProps) {
  const quickPdfInputRef = useRef<HTMLInputElement>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [isSplittingVertical, setIsSplittingVertical] = useState(false);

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

  const renderCompiledViewer = () => (
    <div className="flex h-full w-full flex-col bg-app">
      {/* Sub-bar Info Target Kompilasi pada Panel Compiled PDF */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-subtle bg-panel/80 px-3 text-[11px] text-secondary gap-2">
        <div className="flex items-center gap-2 truncate">
          {compiledFromFileName && compiledPdfUrl ? (
            <span className="truncate">
              Hasil kompilasi:{" "}
              <code className="text-accent font-mono font-semibold">
                {compiledFromFileName}
              </code>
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
              title={`Dokumen Utama: ${mainDocumentFile.name}. Jika kompilasi file aktif error, sistem otomatis beralih mengompilasi file ini.`}
              className="hidden sm:inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.2 text-[10px] font-medium text-amber-600 dark:text-amber-400"
            >
              <Star className="w-2.5 h-2.5 fill-current text-amber-500" />
              Main: <strong className="font-mono">{mainDocumentFile.name}</strong>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {mainDocumentFile &&
            compileTargetFile &&
            mainDocumentFile.id !== compileTargetFile.id &&
            onCompileMainDocument && (
              <button
                type="button"
                disabled={isCompiling}
                onClick={onCompileMainDocument}
                title={`Kompilasi Dokumen Utama: ${mainDocumentFile.name}`}
                className="inline-flex items-center gap-1 rounded bg-surface border border-subtle px-2 py-0.5 text-[10px] font-semibold text-secondary hover:text-main hover:bg-hover disabled:opacity-50 transition"
              >
                <Star className="w-2.5 h-2.5 fill-current text-amber-500" />
                <span>Compile Main</span>
              </button>
            )}

          {compileTargetFile && (
            <button
              type="button"
              disabled={isCompiling}
              onClick={handleTriggerCompile}
              className="inline-flex items-center gap-1 rounded bg-accent px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition"
            >
              {isCompiling ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              <span>
                {isCompiling
                  ? "Compiling..."
                  : `Recompile ${compileTargetFile.name}`}
              </span>
            </button>
          )}
        </div>
      </div>

      {compileNotice && (
        <div className="m-3 flex items-start justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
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
        <div className="m-3 flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
          <div className="whitespace-pre-wrap font-mono text-[11px]">
            {compileError}
          </div>
        </div>
      )}

      {compiledPdfUrl ? (
        <iframe
          src={compiledPdfUrl}
          title="Compiled LaTeX PDF"
          className={`h-full w-full border-0 bg-surface ${
            disableIframePointers ? "pointer-events-none" : ""
          }`}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="rounded-2xl border border-subtle bg-surface p-6 max-w-sm shadow-sm">
            <Eye className="w-8 h-8 text-accent mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-main">
              Compiled PDF Preview
            </h3>
            <p className="mt-1.5 text-xs text-secondary leading-relaxed">
              Kompilasi tab aktif{" "}
              <code className="font-mono text-accent font-semibold">
                {compileTargetFile?.name ?? ".tex"}
              </code>{" "}
              {mainDocumentFile && mainDocumentFile.id !== compileTargetFile?.id && (
                <>
                  atau Dokumen Utama{" "}
                  <code className="font-mono text-amber-600 font-semibold">
                    {mainDocumentFile.name}
                  </code>
                </>
              )}{" "}
              untuk menampilkan hasil dokumen PDF di sini. Jika file aktif mengalami error (misal sub-file), sistem otomatis mengompilasi Dokumen Utama.
            </p>
            <button
              type="button"
              disabled={isCompiling || !compileTargetFile}
              onClick={handleTriggerCompile}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-accent-hover disabled:opacity-50 transition"
            >
              {isCompiling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>
                {isCompiling
                  ? `Compiling ${compileTargetFile?.name ?? ""}...`
                  : compileTargetFile
                  ? `Compile ${compileTargetFile.name}`
                  : "Compile PDF"}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const renderSourceViewer = () => (
    <div className="flex h-full w-full flex-col bg-app min-h-0">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-subtle bg-panel px-3">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="text-[11px] font-medium text-secondary shrink-0">
            PDF Sumber:
          </span>
          {referencePdfs.length > 0 ? (
            <select
              value={selectedPdfId ?? referencePdfs[0].id}
              onChange={(e) => onSelectPdfId(e.target.value)}
              className="max-w-[210px] truncate rounded bg-surface border border-subtle px-2 py-0.5 text-xs text-main focus:outline-none focus:border-cite"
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
            className="inline-flex items-center gap-1 rounded bg-surface border border-subtle px-2 py-0.5 text-[11px] text-main hover:bg-hover transition"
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
          verification={verification}
        />
      </div>
    </div>
  );

  return (
    <section className="flex h-full w-full flex-col bg-app text-main">
      {/* Toolbar Atas Panel PDF: Tombol Compile Menyatu dengan Compiled PDF */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-subtle bg-panel px-2.5 gap-2">
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar">
          {/* Kapsul Terpadu: [Compiled PDF | Compile] */}
          <div className="inline-flex items-center rounded-lg border border-subtle bg-app p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onChangeMode("compiled")}
              className={`inline-flex items-center gap-1.5 rounded-l-md px-2.5 py-1 text-xs font-semibold transition ${
                mode === "compiled"
                  ? "bg-surface text-accent shadow-2xs"
                  : "text-secondary hover:text-main"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Compiled PDF</span>
            </button>

            <button
              type="button"
              onClick={handleTriggerCompile}
              disabled={isCompiling || !compileTargetFile}
              title={
                compileTargetFile
                  ? `Compile tab aktif: ${compileTargetFile.name}`
                  : "Pilih tab .tex untuk dikompilasi"
              }
              className="ml-0.5 inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-white shadow-2xs hover:bg-accent-hover disabled:opacity-50 transition"
            >
              {isCompiling ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              <span>{isCompiling ? "Compiling..." : "Compile"}</span>
            </button>
          </div>

          {/* Switcher Source PDF & Split View */}
          <div className="inline-flex rounded-lg bg-app p-0.5 border border-subtle shrink-0">
            <button
              type="button"
              onClick={() => onChangeMode("source")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                mode === "source"
                  ? "bg-surface text-cite shadow-2xs"
                  : "text-secondary hover:text-main"
              }`}
            >
              <FileSearch className="w-3.5 h-3.5" />
              <span>Source PDF ({referencePdfs.length})</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeMode("split")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                mode === "split"
                  ? "bg-surface text-main shadow-2xs"
                  : "text-secondary hover:text-main"
              }`}
            >
              <Columns2 className="w-3.5 h-3.5 rotate-90" />
              <span>Split</span>
            </button>
          </div>
        </div>

        {/* Tombol Geser Urutan Panel PDF */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={!canMoveLeft}
            onClick={onMovePaneLeft}
            title="Geser panel PDF ke kiri"
            className="rounded p-1 text-muted hover:bg-hover hover:text-main disabled:opacity-25"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canMoveRight}
            onClick={onMovePaneRight}
            title="Geser panel PDF ke kanan"
            className="rounded p-1 text-muted hover:bg-hover hover:text-main disabled:opacity-25"
          >
            <ArrowRight className="w-3.5 h-3.5" />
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

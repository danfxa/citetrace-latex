"use client";

import React, { Component, useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { CandidateMatch, CitationVerifyResponse } from "@/types/project";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | null;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

class PdfErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, error: undefined });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full flex-col items-center justify-center p-6 text-center bg-app text-secondary">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-500/10 text-rose-600 mb-3">
            <AlertCircle className="w-5 h-5" />
          </div>
          <p className="text-xs font-semibold text-main">
            Terjadi transisi saat memuat PDF
          </p>
          <p className="mt-1 max-w-xs text-[11px] text-muted">
            {this.state.error?.message ||
              "Koneksi penampil PDF sedang diperbarui."}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, error: undefined })}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Muat Ulang Tampilan</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

interface LazyPdfPageProps {
  pageNumber: number;
  scale: number;
  isMatchedPage: boolean;
  boxesToRender: CandidateMatch["line_bboxes"];
  highlightAnchorRef: React.RefObject<HTMLDivElement>;
  scrollRootRef: React.RefObject<HTMLDivElement>;
}

const LazyPdfPage = React.memo(function LazyPdfPage({
  pageNumber,
  scale,
  isMatchedPage,
  boxesToRender,
  highlightAnchorRef,
  scrollRootRef,
}: LazyPdfPageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Render first 3 pages immediately and always render the matched citation page
  const [isVisible, setIsVisible] = useState<boolean>(
    pageNumber <= 3 || isMatchedPage
  );
  const [measuredHeight, setMeasuredHeight] = useState<number>(
    Math.round(792 * scale)
  );
  const [measuredWidth, setMeasuredWidth] = useState<number>(
    Math.round(612 * scale)
  );

  useEffect(() => {
    if (isMatchedPage) {
      setIsVisible(true);
    }
  }, [isMatchedPage]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsVisible(true);
          } else if (!isMatchedPage && pageNumber > 3) {
            // Unmount off-screen canvas/text layers to keep memory low on 50-200p PDFs
            setIsVisible(false);
          }
        }
      },
      {
        root: scrollRootRef.current,
        rootMargin: "700px 0px",
        threshold: 0,
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [isMatchedPage, pageNumber, scrollRootRef]);

  const shouldRender = isVisible || isMatchedPage;

  return (
    <div
      ref={containerRef}
      style={{
        minWidth: `${measuredWidth}px`,
        minHeight: `${measuredHeight}px`,
      }}
      className="relative shadow-md ring-1 ring-subtle bg-white flex items-center justify-center"
    >
      {shouldRender ? (
        <Page
          pageNumber={pageNumber}
          scale={scale}
          renderTextLayer={true}
          renderAnnotationLayer={false}
          onRenderSuccess={() => {
            if (containerRef.current) {
              const rect = containerRef.current.getBoundingClientRect();
              if (rect.height > 100) setMeasuredHeight(Math.round(rect.height));
              if (rect.width > 100) setMeasuredWidth(Math.round(rect.width));
            }
          }}
          onLoadError={(err) => {
            console.warn(`Page ${pageNumber} load error suppressed:`, err);
          }}
        />
      ) : (
        <div className="flex flex-col items-center justify-center text-[11px] text-muted select-none">
          <span>Halaman {pageNumber}</span>
        </div>
      )}

      {isMatchedPage &&
        boxesToRender.map((box, bIdx) => (
          <div
            key={`hl_${pageNumber}_${bIdx}`}
            ref={bIdx === 0 ? highlightAnchorRef : undefined}
            style={{
              left: `${box.nx0 * 100}%`,
              top: `${box.ny0 * 100}%`,
              width: `${Math.max(0.5, (box.nx1 - box.nx0) * 100)}%`,
              height: `${Math.max(0.5, (box.ny1 - box.ny0) * 100)}%`,
            }}
            className="pointer-events-none absolute z-20 rounded-[2px] bg-amber-300/45 ring-1 ring-amber-600/80 mix-blend-multiply transition-all duration-300"
          />
        ))}
    </div>
  );
});

interface SourcePdfHighlighterProps {
  pdfUrl: string | null;
  pdfName?: string;
  citationKey?: string | null;
  verification: CitationVerifyResponse | null;
  onInsertParaphrase?: (latexText: string, citationKey: string) => void;
}

function SourcePdfHighlighterInner({
  pdfUrl,
  pdfName,
  citationKey,
  verification,
  onInsertParaphrase,
}: SourcePdfHighlighterProps) {
  const [numPages, setNumPages] = useState<number>(0);
  const [isDocumentLoaded, setIsDocumentLoaded] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scale, setScale] = useState<number>(1.05);
  const [activeCandidateIdx, setActiveCandidateIdx] = useState<number>(0);

  // Selection-to-Paraphrase + Citation state
  const [selectedPdfText, setSelectedPdfText] = useState<string>("");
  const [paraLang, setParaLang] = useState<"id" | "en">("id");
  const [paraStyle, setParaStyle] = useState<"formal" | "concise">("formal");
  const [isParaphrasing, setIsParaphrasing] = useState<boolean>(false);
  const [paraError, setParaError] = useState<string | null>(null);
  const [paraPreviewText, setParaPreviewText] = useState<string | null>(null);
  const [paraInsertedNotice, setParaInsertedNotice] = useState<string | null>(
    null
  );

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const highlightAnchorRef = useRef<HTMLDivElement>(null);

  const effectiveCitationKey = (
    citationKey ||
    verification?.citation_key ||
    (pdfName || verification?.pdf_filename || "ref").replace(/\.pdf$/i, "")
  )
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9_:-]/g, "") || "ref";

  const handleCapturePdfSelection = () => {
    if (typeof window === "undefined") return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    if (
      sel.anchorNode &&
      !container.contains(sel.anchorNode) &&
      sel.focusNode &&
      !container.contains(sel.focusNode)
    ) {
      return;
    }
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length >= 12) {
      setSelectedPdfText(text);
      setParaError(null);
      setParaPreviewText(null);
      setParaInsertedNotice(null);
    }
  };

  const runParaphrase = async (insertImmediately: boolean) => {
    if (!selectedPdfText || isParaphrasing) return;
    setIsParaphrasing(true);
    setParaError(null);
    try {
      const res = await fetch("/api/citations/paraphrase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selected_text: selectedPdfText,
          citation_key: effectiveCitationKey,
          pdf_filename: pdfName ?? verification?.pdf_filename ?? null,
          language: paraLang,
          style: paraStyle,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        latex_text?: string;
        citation_key?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.latex_text) {
        throw new Error(
          data?.error || `Gagal memproses parafrase (HTTP ${res.status}).`
        );
      }

      if (insertImmediately && onInsertParaphrase) {
        onInsertParaphrase(
          data.latex_text,
          data.citation_key || effectiveCitationKey
        );
        window.getSelection()?.removeAllRanges();
        setSelectedPdfText("");
        setParaPreviewText(null);
        setParaInsertedNotice(
          `Parafrase + \\cite{${data.citation_key || effectiveCitationKey}} disisipkan ke editor.`
        );
        setTimeout(() => setParaInsertedNotice(null), 4000);
      } else {
        setParaPreviewText(data.latex_text);
      }
    } catch (err) {
      setParaError(
        err instanceof Error ? err.message : "Gagal memproses parafrase AI."
      );
    } finally {
      setIsParaphrasing(false);
    }
  };

  const handleConfirmInsertPreview = () => {
    if (!paraPreviewText || !onInsertParaphrase) return;
    onInsertParaphrase(paraPreviewText, effectiveCitationKey);
    window.getSelection()?.removeAllRanges();
    setSelectedPdfText("");
    setParaPreviewText(null);
    setParaInsertedNotice(
      `Parafrase + \\cite{${effectiveCitationKey}} disisipkan ke editor.`
    );
    setTimeout(() => setParaInsertedNotice(null), 4000);
  };

  // Reset page count and loading state immediately whenever active pdfUrl changes
  useEffect(() => {
    setNumPages(0);
    setIsDocumentLoaded(false);
    setLoadError(null);
    setSelectedPdfText("");
    setParaPreviewText(null);
    setParaError(null);
  }, [pdfUrl]);

  const allCandidates: CandidateMatch[] = verification
    ? [verification.best_match, ...verification.alternatives]
    : [];
  const activeMatch: CandidateMatch | null =
    allCandidates[activeCandidateIdx] ?? null;

  useEffect(() => {
    setActiveCandidateIdx(0);
  }, [verification]);

  useEffect(() => {
    if (!activeMatch || !isDocumentLoaded) return;
    const timer = setTimeout(() => {
      highlightAnchorRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [activeMatch, isDocumentLoaded, numPages, scale]);

  if (!pdfUrl) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center bg-app text-secondary">
        <Sparkles className="w-8 h-8 text-cite/80 mb-3" />
        <p className="text-sm font-semibold text-main">
          Belum Ada PDF Sumber yang Dipilih
        </p>
        <p className="mt-1 max-w-xs text-xs text-secondary leading-relaxed">
          Unggah PDF penelitian di tab{" "}
          <strong className="text-cite">PDF</strong> atau klik{" "}
          <span className="text-accent font-semibold">
            Verify Citation in Source
          </span>{" "}
          pada kalimat bersitasi <code>\cite&#123;key&#125;</code>.
        </p>
      </div>
    );
  }

  const boxesToRender =
    activeMatch && activeMatch.line_bboxes.length > 0
      ? activeMatch.line_bboxes
      : activeMatch
      ? [activeMatch.union_bbox]
      : [];

  return (
    <div className="flex h-full flex-col bg-app text-main">
      {/* Match Inspector Banner */}
      {verification && activeMatch && (() => {
        const pct = activeMatch.similarity_score * 100;
        const verdict =
          activeMatch.verdict ??
          (pct >= 75 ? "strong" : pct >= 45 ? "partial" : "weak");
        const badgeStyle =
          verdict === "strong"
            ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
            : verdict === "partial"
            ? "bg-amber-500/20 text-amber-400 border border-amber-500/40"
            : "bg-rose-500/20 text-rose-400 border border-rose-500/40";
        const verdictLabel =
          verdict === "strong"
            ? "Cocok Kuat"
            : verdict === "partial"
            ? "Terkait Sebagian"
            : "Kurang Sesuai";

        return (
          <div className="shrink-0 border-b border-cite/30 bg-cite-bg px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}
                >
                  {pct.toFixed(1)}% · {verdictLabel}
                </span>
                <span className="text-xs text-main">
                  Halaman <strong>{activeMatch.page_number}</strong> pada{" "}
                  <code className="text-cite font-semibold">
                    {verification.pdf_filename}
                  </code>
                </span>
              </div>

              {allCandidates.length > 1 && (
                <div className="flex items-center gap-1 text-[11px] text-secondary">
                  <button
                    type="button"
                    disabled={activeCandidateIdx === 0}
                    onClick={() =>
                      setActiveCandidateIdx((i) => Math.max(0, i - 1))
                    }
                    className="p-0.5 rounded hover:bg-hover disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span>
                    Kandidat #{activeCandidateIdx + 1} / {allCandidates.length}
                  </span>
                  <button
                    type="button"
                    disabled={activeCandidateIdx >= allCandidates.length - 1}
                    onClick={() =>
                      setActiveCandidateIdx((i) =>
                        Math.min(allCandidates.length - 1, i + 1)
                      )
                    }
                    className="p-0.5 rounded hover:bg-hover disabled:opacity-40"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
            <p className="mt-1.5 line-clamp-2 text-xs text-main italic">
              &ldquo;{activeMatch.matched_sentence}&rdquo;
            </p>
            {activeMatch.reason && (
              <p className="mt-1 text-[11px] text-secondary leading-snug">
                <span className="font-semibold text-main">Analisis AI:</span>{" "}
                {activeMatch.reason}
              </p>
            )}
          </div>
        );
      })()}

      {/* Zoom & Document Info Subbar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-subtle bg-panel px-3 text-xs text-secondary gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate font-mono text-[11px] text-main">
            {pdfName ?? verification?.pdf_filename ?? "Reference.pdf"}
            {numPages > 0 ? ` (${numPages} hal)` : ""}
          </span>
          {onInsertParaphrase && (
            <span className="hidden lg:inline-flex items-center gap-1 rounded bg-[#239b56]/10 border border-[#239b56]/25 px-1.5 py-0.5 text-[10px] text-[#27b863] shrink-0">
              <Sparkles className="w-2.5 h-2.5" />
              Blok teks PDF untuk Parafrase + Sitasi
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))
            }
            className="rounded p-1 hover:bg-hover text-main"
            title="Perkecil"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center text-[11px]">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setScale((s) => Math.min(2.2, +(s + 0.15).toFixed(2)))
            }
            className="rounded p-1 hover:bg-hover text-main"
            title="Perbesar"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Transient Confirmation Toast after Inserting Paraphrase */}
      {paraInsertedNotice && (
        <div className="shrink-0 flex items-center justify-between gap-2 border-b border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 text-[11.5px] font-medium text-emerald-400">
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{paraInsertedNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setParaInsertedNotice(null)}
            className="p-0.5 hover:text-white"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Selection-to-Paraphrase + Citation Action Bar */}
      {selectedPdfText && onInsertParaphrase && (
        <div className="shrink-0 border-b border-[#239b56]/40 bg-panel px-3 py-2.5 shadow-md space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-[#27b863] shrink-0" />
              <span className="text-[11px] font-semibold text-main">
                Parafrase Teks PDF
              </span>
              <code className="rounded bg-cite-bg border border-cite/30 px-1.5 py-0.5 text-[10px] font-mono text-cite">
                \cite&#123;{effectiveCitationKey}&#125;
              </code>
            </div>

            <div className="flex items-center gap-1.5">
              {/* Language Toggle: ID | EN */}
              <div className="inline-flex rounded border border-subtle bg-app p-0.5 text-[10px] font-semibold">
                <button
                  type="button"
                  onClick={() => setParaLang("id")}
                  className={`rounded px-1.5 py-0.5 transition ${
                    paraLang === "id"
                      ? "bg-[#1e7a44] text-white"
                      : "text-secondary hover:text-main"
                  }`}
                >
                  ID
                </button>
                <button
                  type="button"
                  onClick={() => setParaLang("en")}
                  className={`rounded px-1.5 py-0.5 transition ${
                    paraLang === "en"
                      ? "bg-[#1e7a44] text-white"
                      : "text-secondary hover:text-main"
                  }`}
                >
                  EN
                </button>
              </div>

              {/* Style Toggle: Akademik | Ringkas */}
              <div className="inline-flex rounded border border-subtle bg-app p-0.5 text-[10px] font-semibold">
                <button
                  type="button"
                  onClick={() => setParaStyle("formal")}
                  className={`rounded px-1.5 py-0.5 transition ${
                    paraStyle === "formal"
                      ? "bg-surface text-main"
                      : "text-secondary hover:text-main"
                  }`}
                >
                  Akademik
                </button>
                <button
                  type="button"
                  onClick={() => setParaStyle("concise")}
                  className={`rounded px-1.5 py-0.5 transition ${
                    paraStyle === "concise"
                      ? "bg-surface text-main"
                      : "text-secondary hover:text-main"
                  }`}
                >
                  Ringkas
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedPdfText("");
                  setParaPreviewText(null);
                  setParaError(null);
                  window.getSelection()?.removeAllRanges();
                }}
                title="Tutup"
                className="rounded p-1 text-muted hover:bg-hover hover:text-main"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <p className="line-clamp-2 rounded bg-app/70 border border-subtle px-2.5 py-1.5 text-[11px] text-secondary italic">
            &ldquo;{selectedPdfText}&rdquo;
          </p>

          {paraError && (
            <div className="flex items-start gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-400">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{paraError}</span>
            </div>
          )}

          {paraPreviewText !== null ? (
            <div className="space-y-2">
              <label className="block text-[10.5px] font-semibold text-[#27b863]">
                Hasil Parafrase + Sitasi (bisa diedit sebelum disisipkan):
              </label>
              <textarea
                rows={3}
                value={paraPreviewText}
                onChange={(e) => setParaPreviewText(e.target.value)}
                className="w-full rounded-md border border-[#239b56]/50 bg-app px-2.5 py-1.5 font-mono text-[11.5px] text-main focus:outline-none focus:border-[#27b863]"
              />
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <button
                  type="button"
                  disabled={isParaphrasing}
                  onClick={() => runParaphrase(false)}
                  className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-secondary hover:bg-hover hover:text-main disabled:opacity-50 transition"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${isParaphrasing ? "animate-spin" : ""}`}
                  />
                  <span>Parafrase Ulang</span>
                </button>
                <button
                  type="button"
                  disabled={!paraPreviewText.trim()}
                  onClick={handleConfirmInsertPreview}
                  className="inline-flex items-center gap-1 rounded-md bg-[#1f8a4c] hover:bg-[#19733f] px-3 py-1 text-[11px] font-semibold text-white shadow-xs disabled:opacity-50 transition"
                >
                  <ArrowDownToLine className="w-3 h-3" />
                  <span>Sisipkan ke Editor</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                disabled={isParaphrasing}
                onClick={() => runParaphrase(false)}
                className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-main hover:bg-hover disabled:opacity-50 transition"
              >
                <Eye className="w-3 h-3 text-secondary" />
                <span>Pratinjau Dulu</span>
              </button>
              <button
                type="button"
                disabled={isParaphrasing}
                onClick={() => runParaphrase(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#1f8a4c] hover:bg-[#19733f] px-3 py-1 text-[11px] font-semibold text-white shadow-xs disabled:opacity-60 transition"
              >
                {isParaphrasing ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Memparafrase...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3 h-3" />
                    <span>Parafrase &amp; Masuk Editor</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Scrollable Pages with Custom Bounding-Box Overlays */}
      <div
        ref={scrollContainerRef}
        onMouseUp={handleCapturePdfSelection}
        className="flex-1 overflow-auto bg-app p-4"
      >
        <Document
          key={pdfUrl}
          file={pdfUrl}
          onLoadSuccess={({ numPages: loadedPages }) => {
            setNumPages(loadedPages);
            setIsDocumentLoaded(true);
            setLoadError(null);
          }}
          onLoadError={(err) => {
            setIsDocumentLoaded(false);
            setNumPages(0);
            setLoadError(err.message || "Gagal memuat dokumen PDF.");
          }}
          onSourceError={(err) => {
            setIsDocumentLoaded(false);
            setNumPages(0);
            setLoadError(err.message || "Gagal membaca sumber PDF.");
          }}
          className="flex flex-col items-center gap-5"
          loading={
            <div className="flex flex-col items-center justify-center py-12 gap-2 text-xs text-secondary">
              <Loader2 className="w-5 h-5 animate-spin text-cite" />
              <span>Memuat dokumen PDF sumber...</span>
            </div>
          }
          error={
            <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-rose-500">
              <AlertCircle className="w-5 h-5 mb-1.5 text-rose-500" />
              <span>
                {loadError || "Tidak dapat memuat PDF. File mungkin sedang diakses."}
              </span>
            </div>
          }
        >
          {isDocumentLoaded &&
            numPages > 0 &&
            Array.from({ length: numPages }, (_, index) => {
              const pageNumber = index + 1;
              const isMatchedPage = activeMatch?.page_number === pageNumber;

              return (
                <LazyPdfPage
                  key={`page_${pageNumber}`}
                  pageNumber={pageNumber}
                  scale={scale}
                  isMatchedPage={isMatchedPage}
                  boxesToRender={boxesToRender}
                  highlightAnchorRef={highlightAnchorRef}
                  scrollRootRef={scrollContainerRef}
                />
              );
            })}
        </Document>
      </div>
    </div>
  );
}

export default function SourcePdfHighlighter(props: SourcePdfHighlighterProps) {
  return (
    <PdfErrorBoundary resetKey={props.pdfUrl}>
      <SourcePdfHighlighterInner {...props} />
    </PdfErrorBoundary>
  );
}

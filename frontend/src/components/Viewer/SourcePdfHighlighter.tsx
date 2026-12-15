"use client";

import React, { Component, useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RotateCcw,
  Sparkles,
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
  verification: CitationVerifyResponse | null;
}

function SourcePdfHighlighterInner({
  pdfUrl,
  pdfName,
  verification,
}: SourcePdfHighlighterProps) {
  const [numPages, setNumPages] = useState<number>(0);
  const [isDocumentLoaded, setIsDocumentLoaded] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scale, setScale] = useState<number>(1.05);
  const [activeCandidateIdx, setActiveCandidateIdx] = useState<number>(0);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const highlightAnchorRef = useRef<HTMLDivElement>(null);

  // Reset page count and loading state immediately whenever active pdfUrl changes
  useEffect(() => {
    setNumPages(0);
    setIsDocumentLoaded(false);
    setLoadError(null);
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
      {verification && activeMatch && (
        <div className="shrink-0 border-b border-cite/30 bg-cite-bg px-3.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-semibold text-accent">
                {(activeMatch.similarity_score * 100).toFixed(1)}% Kemiripan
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
        </div>
      )}

      {/* Zoom & Document Info Subbar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-subtle bg-panel px-3 text-xs text-secondary">
        <span className="truncate font-mono text-[11px] text-main">
          {pdfName ?? verification?.pdf_filename ?? "Reference.pdf"}
          {numPages > 0 ? ` (${numPages} hal)` : ""}
        </span>
        <div className="flex items-center gap-1.5">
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

      {/* Scrollable Pages with Custom Bounding-Box Overlays */}
      <div
        ref={scrollContainerRef}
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

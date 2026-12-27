"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  FileSearch,
  Highlighter,
  Loader2,
  LogOut,
  MessageSquare,
  MessageSquarePlus,
  RefreshCw,
  Send,
  Sparkles,
  Strikethrough,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  AnnotationKind,
  CollaboratorRole,
  NormalizedRect,
  SupervisorAnnotation,
} from "@/types/project";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

interface PendingSelection {
  pageNumber: number;
  selectedText: string;
  lineBoxes: NormalizedRect[];
  anchorX: number; // viewport px for floating action bar
  anchorY: number;
}

interface SupervisorPdfReviewProps {
  mode: "supervisor-full" | "owner-panel";
  projectId: string;
  projectName: string;
  pdfUrl: string | null;
  isCompiling: boolean;
  compileError: string | null;
  onRecompile: () => void;
  currentUserId: string;
  currentUserName: string;
  currentUserRole: CollaboratorRole;
  annotations: SupervisorAnnotation[];
  isLoadingAnnotations?: boolean;
  onAnnotationsChange: (next: SupervisorAnnotation[]) => void;
  onRefreshAnnotations: () => void;
  onBackToDashboard?: () => void;
  onLogout?: () => Promise<void> | void;
  onClosePanel?: () => void;
  onJumpToTextInEditor?: (quotedText: string) => void;
}

function mergeLineRects(rects: NormalizedRect[]): NormalizedRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) =>
    Math.abs(a.ny0 - b.ny0) > 0.008 ? a.ny0 - b.ny0 : a.nx0 - b.nx0
  );

  const merged: NormalizedRect[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (
      last &&
      Math.abs(last.ny0 - r.ny0) < 0.012 &&
      Math.abs(last.ny1 - r.ny1) < 0.014 &&
      r.nx0 <= last.nx1 + 0.025
    ) {
      last.nx0 = Math.min(last.nx0, r.nx0);
      last.ny0 = Math.min(last.ny0, r.ny0);
      last.nx1 = Math.max(last.nx1, r.nx1);
      last.ny1 = Math.max(last.ny1, r.ny1);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

export default function SupervisorPdfReview({
  mode,
  projectId,
  projectName,
  pdfUrl,
  isCompiling,
  compileError,
  onRecompile,
  currentUserId,
  currentUserName,
  currentUserRole,
  annotations,
  isLoadingAnnotations = false,
  onAnnotationsChange,
  onRefreshAnnotations,
  onBackToDashboard,
  onLogout,
  onClosePanel,
  onJumpToTextInEditor,
}: SupervisorPdfReviewProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const [numPages, setNumPages] = useState<number>(0);
  const [pageWidth, setPageWidth] = useState<number>(760);
  const [filter, setFilter] = useState<"all" | "open" | "resolved">("all");
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(
    null
  );

  // Selection -> Highlight / Strikethrough composer
  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);
  const [composerKind, setComposerKind] = useState<AnnotationKind | null>(null);
  const [composerComment, setComposerComment] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Replies
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyAnnotationId, setBusyAnnotationId] = useState<string | null>(null);

  const canCreateAnnotation =
    currentUserRole === "supervisor" ||
    currentUserRole === "owner" ||
    currentUserRole === "editor";

  const filteredAnnotations = useMemo(() => {
    return annotations.filter((a) => {
      if (filter === "open") return !a.resolved;
      if (filter === "resolved") return a.resolved;
      return true;
    });
  }, [annotations, filter]);

  const openCount = useMemo(
    () => annotations.filter((a) => !a.resolved).length,
    [annotations]
  );

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, Array<SupervisorAnnotation & { numberIndex: number }>>();
    annotations.forEach((ann, idx) => {
      const list = map.get(ann.pageNumber) ?? [];
      list.push({ ...ann, numberIndex: idx + 1 });
      map.set(ann.pageNumber, list);
    });
    return map;
  }, [annotations]);

  const scrollToAnnotation = useCallback((ann: SupervisorAnnotation) => {
    setActiveAnnotationId(ann.id);
    const pageEl = pageRefs.current.get(ann.pageNumber);
    if (pageEl) {
      pageEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  // Capture mouse text selection inside any rendered PDF page
  const handlePdfMouseUp = useCallback(() => {
    if (!canCreateAnnotation) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      if (!composerKind) setPendingSelection(null);
      return;
    }

    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < 2) {
      if (!composerKind) setPendingSelection(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const ancestor = range.commonAncestorContainer;
    const startEl =
      ancestor.nodeType === Node.ELEMENT_NODE
        ? (ancestor as HTMLElement)
        : ancestor.parentElement;
    const pageWrapper = startEl?.closest(
      "[data-pdf-page-wrapper]"
    ) as HTMLElement | null;

    if (!pageWrapper) return;
    const pageNumber = Number(pageWrapper.dataset.pageNumber || "1");
    const pageRect = pageWrapper.getBoundingClientRect();
    if (pageRect.width <= 0 || pageRect.height <= 0) return;

    const rawRects = Array.from(range.getClientRects()).filter(
      (r) => r.width > 1.5 && r.height > 1.5
    );
    const normalized: NormalizedRect[] = rawRects
      .map((r) => ({
        nx0: Math.max(0, Math.min(1, (r.left - pageRect.left) / pageRect.width)),
        ny0: Math.max(0, Math.min(1, (r.top - pageRect.top) / pageRect.height)),
        nx1: Math.max(0, Math.min(1, (r.right - pageRect.left) / pageRect.width)),
        ny1: Math.max(0, Math.min(1, (r.bottom - pageRect.top) / pageRect.height)),
      }))
      .filter((r) => r.nx1 > r.nx0 + 0.002 && r.ny1 > r.ny0 + 0.002);

    const lineBoxes = mergeLineRects(normalized);
    if (lineBoxes.length === 0) return;

    const bounding = range.getBoundingClientRect();
    setPendingSelection({
      pageNumber,
      selectedText: text.slice(0, 600),
      lineBoxes,
      anchorX: Math.min(
        window.innerWidth - 260,
        Math.max(24, bounding.left + bounding.width / 2 - 115)
      ),
      anchorY: Math.max(72, bounding.top - 52),
    });
    setComposerKind(null);
    setActionError(null);
  }, [canCreateAnnotation, composerKind]);

  // Clear floating selection bar when clicking Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPendingSelection(null);
        setComposerKind(null);
        setComposerComment("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleSaveAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingSelection || !composerKind || !composerComment.trim()) return;
    setIsSubmitting(true);
    setActionError(null);
    try {
      const res = await fetch("/api/projects/annotations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": currentUserId,
        },
        body: JSON.stringify({
          projectId,
          pageNumber: pendingSelection.pageNumber,
          kind: composerKind,
          selectedText: pendingSelection.selectedText,
          comment: composerComment.trim(),
          authorName: currentUserName,
          lineBoxes: pendingSelection.lineBoxes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan feedback.");

      const nextList = [...annotations, data.annotation as SupervisorAnnotation];
      onAnnotationsChange(nextList);
      setActiveAnnotationId(data.annotation.id);
      setPendingSelection(null);
      setComposerKind(null);
      setComposerComment("");
      window.getSelection()?.removeAllRanges();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Gagal menyimpan feedback."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleResolved = async (ann: SupervisorAnnotation) => {
    setBusyAnnotationId(ann.id);
    try {
      const res = await fetch("/api/projects/annotations", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": currentUserId,
        },
        body: JSON.stringify({
          projectId,
          annotationId: ann.id,
          resolved: !ann.resolved,
          authorName: currentUserName,
        }),
      });
      const data = await res.json();
      if (res.ok && data.annotation) {
        onAnnotationsChange(
          annotations.map((item) =>
            item.id === ann.id ? (data.annotation as SupervisorAnnotation) : item
          )
        );
      }
    } finally {
      setBusyAnnotationId(null);
    }
  };

  const handleSendReply = async (ann: SupervisorAnnotation) => {
    const draft = (replyDrafts[ann.id] ?? "").trim();
    if (!draft) return;
    setBusyAnnotationId(ann.id);
    try {
      const res = await fetch("/api/projects/annotations", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": currentUserId,
        },
        body: JSON.stringify({
          projectId,
          annotationId: ann.id,
          replyText: draft,
          authorName: currentUserName,
        }),
      });
      const data = await res.json();
      if (res.ok && data.annotation) {
        onAnnotationsChange(
          annotations.map((item) =>
            item.id === ann.id ? (data.annotation as SupervisorAnnotation) : item
          )
        );
        setReplyDrafts((prev) => ({ ...prev, [ann.id]: "" }));
      }
    } finally {
      setBusyAnnotationId(null);
    }
  };

  const handleDeleteAnnotation = async (ann: SupervisorAnnotation) => {
    setBusyAnnotationId(ann.id);
    try {
      const res = await fetch(
        `/api/projects/annotations?projectId=${encodeURIComponent(
          projectId
        )}&annotationId=${encodeURIComponent(ann.id)}`,
        {
          method: "DELETE",
          headers: { "x-citetrace-user-id": currentUserId },
        }
      );
      if (res.ok) {
        onAnnotationsChange(annotations.filter((item) => item.id !== ann.id));
        if (activeAnnotationId === ann.id) setActiveAnnotationId(null);
      }
    } finally {
      setBusyAnnotationId(null);
    }
  };

  return (
    <div
      className={
        mode === "owner-panel"
          ? "fixed inset-0 z-50 flex flex-col bg-app text-main"
          : "flex h-screen w-screen flex-col overflow-hidden bg-app text-main"
      }
    >
      {/* Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-subtle bg-panel px-4 gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {mode === "supervisor-full" && onBackToDashboard ? (
            <button
              type="button"
              onClick={onBackToDashboard}
              title="Kembali ke All projects"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1f8a4c] text-white shadow-xs hover:brightness-110 transition"
            >
              <Sparkles className="w-4 h-4" />
            </button>
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-500">
              <MessageSquare className="w-4 h-4" />
            </div>
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-bold text-main">
                {projectName}
              </h1>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                  mode === "supervisor-full"
                    ? "bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/30"
                    : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30"
                }`}
              >
                {mode === "supervisor-full"
                  ? "Mode Supervisor • PDF Only"
                  : `Feedback Supervisor (${openCount} terbuka)`}
              </span>
            </div>
            <p className="truncate text-[11px] text-secondary">
              {mode === "supervisor-full"
                ? `Masuk sebagai ${currentUserName} — Blok teks pada PDF untuk menandai atau mencoret kalimat`
                : "Tinjau coretan & tanda dari pembimbing langsung di atas halaman PDF"}
            </p>
          </div>
        </div>

        {/* Zoom + Refresh + Close / Logout */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden sm:flex items-center rounded-lg border border-subtle bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setPageWidth((w) => Math.max(460, w - 80))}
              title="Perkecil PDF"
              className="rounded p-1 text-secondary hover:bg-hover hover:text-main"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono text-secondary">
              {Math.round((pageWidth / 760) * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setPageWidth((w) => Math.min(1160, w + 80))}
              title="Perbesar PDF"
              className="rounded p-1 text-secondary hover:bg-hover hover:text-main"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onRecompile();
              onRefreshAnnotations();
            }}
            disabled={isCompiling}
            title="Muat ulang & render PDF terbaru"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1f8a4c] hover:bg-[#19733f] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 transition"
          >
            {isCompiling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {isCompiling ? "Merender..." : "Render PDF Terbaru"}
            </span>
          </button>

          {mode === "owner-panel" && onClosePanel && (
            <button
              type="button"
              onClick={onClosePanel}
              className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs font-semibold text-main hover:bg-hover transition"
            >
              <X className="w-3.5 h-3.5" />
              <span>Tutup</span>
            </button>
          )}

          {mode === "supervisor-full" && onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title="Keluar akun"
              className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-secondary hover:bg-rose-500/10 hover:text-rose-500 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split Body: Left = Rendered PDF with Overlay Marks | Right = Feedback Cards */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* LEFT: Interactive Rendered PDF Canvas */}
        <div
          ref={scrollContainerRef}
          onMouseUp={handlePdfMouseUp}
          className="relative flex-1 overflow-y-auto bg-[#1b222c]/25 p-5"
        >
          {/* Instructional Ribbon */}
          <div className="mx-auto mb-4 flex max-w-[780px] flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-main">
            <div className="flex items-center gap-2">
              <Highlighter className="w-4 h-4 text-amber-500 shrink-0" />
              <span>
                <strong>Cara memberi feedback:</strong> Blok (seleksi) kalimat
                langsung di dokumen PDF di bawah, lalu pilih{" "}
                <span className="rounded bg-amber-400/30 px-1 font-semibold">
                  Tandai
                </span>{" "}
                atau{" "}
                <span className="rounded bg-rose-500/20 px-1 font-semibold text-rose-600 dark:text-rose-400 line-through">
                  Coret
                </span>{" "}
                beserta keterangannya.
              </span>
            </div>
            {numPages > 0 && (
              <span className="font-mono text-[11px] text-secondary shrink-0">
                {numPages} halaman
              </span>
            )}
          </div>

          {compileError && (
            <div className="mx-auto mb-4 max-w-[780px] flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-500">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="whitespace-pre-wrap font-mono text-[11px]">
                {compileError}
              </div>
            </div>
          )}

          {!pdfUrl ? (
            <div className="mx-auto mt-12 flex max-w-md flex-col items-center justify-center rounded-2xl border border-subtle bg-panel p-8 text-center shadow-lg">
              {isCompiling ? (
                <>
                  <Loader2 className="w-8 h-8 animate-spin text-[#27b863] mb-3" />
                  <h3 className="text-sm font-bold text-main">
                    Menyiapkan Dokumen PDF...
                  </h3>
                  <p className="mt-1 text-xs text-secondary">
                    Dokumen sedang dikompilasi dari naskah penulis. Mohon tunggu
                    sebentar.
                  </p>
                </>
              ) : (
                <>
                  <FileSearch className="w-8 h-8 text-amber-500 mb-3" />
                  <h3 className="text-sm font-bold text-main">
                    Dokumen PDF Belum Tersedia
                  </h3>
                  <p className="mt-1 text-xs text-secondary">
                    Klik tombol di bawah untuk merender dokumen PDF terbaru agar
                    siap direview.
                  </p>
                  <button
                    type="button"
                    onClick={onRecompile}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1f8a4c] hover:bg-[#19733f] px-4 py-2 text-xs font-semibold text-white transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Render PDF Sekarang</span>
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-5 pb-20">
              <Document
                file={pdfUrl}
                onLoadSuccess={({ numPages: total }) => setNumPages(total)}
                loading={
                  <div className="flex items-center gap-2 py-12 text-xs text-secondary">
                    <Loader2 className="w-4 h-4 animate-spin text-[#27b863]" />
                    <span>Memuat halaman PDF...</span>
                  </div>
                }
              >
                {Array.from({ length: numPages }, (_, i) => i + 1).map(
                  (pageNum) => {
                    const pageAnns = annotationsByPage.get(pageNum) ?? [];
                    const pendingOnThisPage =
                      pendingSelection?.pageNumber === pageNum
                        ? pendingSelection
                        : null;

                    return (
                      <div
                        key={pageNum}
                        ref={(el) => {
                          if (el) pageRefs.current.set(pageNum, el);
                          else pageRefs.current.delete(pageNum);
                        }}
                        data-pdf-page-wrapper="true"
                        data-page-number={pageNum}
                        className="relative mb-5 overflow-hidden rounded-lg bg-white shadow-xl ring-1 ring-black/15"
                        style={{ width: pageWidth }}
                      >
                        <Page
                          pageNumber={pageNum}
                          width={pageWidth}
                          renderTextLayer={true}
                          renderAnnotationLayer={false}
                        />

                        {/* Page Number Corner Tag */}
                        <div className="pointer-events-none absolute bottom-2 right-2.5 z-20 rounded bg-slate-900/65 px-2 py-0.5 text-[10px] font-mono text-white">
                          Hal. {pageNum}
                        </div>

                        {/* Live Preview Overlay for Current Pending Selection */}
                        {pendingOnThisPage && (
                          <div className="pointer-events-none absolute inset-0 z-10">
                            {pendingOnThisPage.lineBoxes.map((box, bIdx) => (
                              <div
                                key={bIdx}
                                style={{
                                  left: `${box.nx0 * 100}%`,
                                  top: `${box.ny0 * 100}%`,
                                  width: `${(box.nx1 - box.nx0) * 100}%`,
                                  height: `${(box.ny1 - box.ny0) * 100}%`,
                                }}
                                className={`absolute rounded-xs ${
                                  composerKind === "strikethrough"
                                    ? "bg-rose-500/25"
                                    : "bg-amber-400/40"
                                }`}
                              >
                                {composerKind === "strikethrough" && (
                                  <div className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-rose-600" />
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Persisted Supervisor Highlights & Strikethroughs */}
                        <div className="pointer-events-none absolute inset-0 z-10">
                          {pageAnns.map((ann) => {
                            const isSelected = activeAnnotationId === ann.id;
                            const firstBox = ann.lineBoxes[0];

                            return (
                              <React.Fragment key={ann.id}>
                                {ann.lineBoxes.map((box, bIdx) => (
                                  <div
                                    key={bIdx}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveAnnotationId(ann.id);
                                    }}
                                    title={`${ann.authorName}: ${ann.comment}`}
                                    style={{
                                      left: `${box.nx0 * 100}%`,
                                      top: `${box.ny0 * 100}%`,
                                      width: `${(box.nx1 - box.nx0) * 100}%`,
                                      height: `${(box.ny1 - box.ny0) * 100}%`,
                                    }}
                                    className={`pointer-events-auto absolute cursor-pointer rounded-xs transition ${
                                      ann.resolved
                                        ? "bg-emerald-400/20 ring-1 ring-emerald-500/40"
                                        : ann.kind === "strikethrough"
                                        ? isSelected
                                          ? "bg-rose-500/30 ring-2 ring-rose-500"
                                          : "bg-rose-500/18 hover:bg-rose-500/28"
                                        : isSelected
                                        ? "bg-amber-300/55 ring-2 ring-amber-500"
                                        : "bg-amber-300/38 hover:bg-amber-300/55"
                                    }`}
                                  >
                                    {ann.kind === "strikethrough" && (
                                      <div
                                        className={`absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 ${
                                          ann.resolved
                                            ? "bg-emerald-600/70"
                                            : "bg-rose-600"
                                        }`}
                                      />
                                    )}
                                  </div>
                                ))}

                                {/* Clickable Numbered Pin Badge */}
                                {firstBox && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveAnnotationId(ann.id);
                                    }}
                                    style={{
                                      left: `${Math.min(
                                        96,
                                        firstBox.nx1 * 100 + 0.4
                                      )}%`,
                                      top: `${Math.max(
                                        0.5,
                                        firstBox.ny0 * 100 - 1.2
                                      )}%`,
                                    }}
                                    title={`Catatan #${ann.numberIndex} — ${ann.authorName}`}
                                    className={`pointer-events-auto absolute z-20 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shadow-md transition ${
                                      ann.resolved
                                        ? "bg-emerald-600"
                                        : ann.kind === "strikethrough"
                                        ? "bg-rose-600"
                                        : "bg-amber-500"
                                    } ${isSelected ? "scale-125 ring-2 ring-white" : ""}`}
                                  >
                                    #{ann.numberIndex}
                                  </button>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>
                      </div>
                    );
                  }
                )}
              </Document>
            </div>
          )}

          {/* Floating Selection Action Bar (Highlight vs Strikethrough) */}
          {pendingSelection && !composerKind && (
            <div
              style={{
                left: pendingSelection.anchorX,
                top: pendingSelection.anchorY,
              }}
              onMouseDown={(e) => e.stopPropagation()}
              className="fixed z-50 flex items-center gap-1.5 rounded-xl border border-subtle bg-panel p-1.5 shadow-2xl"
            >
              <button
                type="button"
                onClick={() => setComposerKind("highlight")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 px-3 py-1.5 text-xs font-bold text-slate-950 transition"
              >
                <Highlighter className="w-3.5 h-3.5" />
                <span>Tandai + Catatan</span>
              </button>
              <button
                type="button"
                onClick={() => setComposerKind("strikethrough")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-bold text-white transition"
              >
                <Strikethrough className="w-3.5 h-3.5" />
                <span>Coret + Catatan</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingSelection(null);
                  window.getSelection()?.removeAllRanges();
                }}
                className="rounded-lg p-1.5 text-secondary hover:bg-hover hover:text-main"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* RIGHT: Anchored Feedback Sidebar */}
        <aside className="flex w-[340px] sm:w-[380px] shrink-0 flex-col border-l border-subtle bg-panel">
          {/* Sidebar Header & Filters */}
          <div className="border-b border-subtle p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-main">
                <MessageSquarePlus className="w-4 h-4 text-amber-500" />
                <span>Catatan Feedback ({annotations.length})</span>
              </div>
              <button
                type="button"
                onClick={onRefreshAnnotations}
                title="Segarkan daftar feedback"
                className="rounded p-1 text-secondary hover:bg-hover hover:text-main transition"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    isLoadingAnnotations ? "animate-spin" : ""
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-lg bg-app p-1 text-[11px] font-semibold">
              {(
                [
                  ["all", `Semua (${annotations.length})`],
                  ["open", `Terbuka (${openCount})`],
                  [
                    "resolved",
                    `Selesai (${annotations.length - openCount})`,
                  ],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-md py-1 transition ${
                    filter === key
                      ? "bg-surface text-main shadow-2xs"
                      : "text-secondary hover:text-main"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Active Composer Card when Supervisor clicked Tandai or Coret */}
          {pendingSelection && composerKind && (
            <form
              onSubmit={handleSaveAnnotation}
              className={`border-b border-subtle p-3.5 space-y-2.5 ${
                composerKind === "strikethrough"
                  ? "bg-rose-500/8"
                  : "bg-amber-500/10"
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                    composerKind === "strikethrough"
                      ? "bg-rose-600 text-white"
                      : "bg-amber-500 text-slate-950"
                  }`}
                >
                  {composerKind === "strikethrough" ? (
                    <>
                      <Strikethrough className="w-3 h-3" />
                      <span>Coret Kalimat (Hal. {pendingSelection.pageNumber})</span>
                    </>
                  ) : (
                    <>
                      <Highlighter className="w-3 h-3" />
                      <span>Tandai Kalimat (Hal. {pendingSelection.pageNumber})</span>
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPendingSelection(null);
                    setComposerKind(null);
                    setComposerComment("");
                  }}
                  className="rounded p-0.5 text-secondary hover:text-main"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div
                className={`rounded-lg border px-2.5 py-2 text-[11.5px] leading-relaxed ${
                  composerKind === "strikethrough"
                    ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-200 line-through decoration-rose-500 decoration-2"
                    : "border-amber-500/30 bg-amber-400/20 text-main"
                }`}
              >
                &ldquo;{pendingSelection.selectedText}&rdquo;
              </div>

              <textarea
                autoFocus
                rows={3}
                required
                value={composerComment}
                onChange={(e) => setComposerComment(e.target.value)}
                placeholder={
                  composerKind === "strikethrough"
                    ? "Tuliskan alasan pencoretan atau saran perbaikan kalimat..."
                    : "Tuliskan catatan, saran, atau pertanyaan untuk kalimat ini..."
                }
                className="w-full resize-none rounded-lg border border-subtle bg-surface p-2.5 text-xs text-main placeholder:text-muted focus:border-accent focus:outline-none"
              />

              {actionError && (
                <p className="text-[11px] text-rose-500">{actionError}</p>
              )}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setComposerKind((k) =>
                      k === "highlight" ? "strikethrough" : "highlight"
                    )
                  }
                  className="text-[11px] font-medium text-secondary hover:text-main underline"
                >
                  Ganti ke{" "}
                  {composerKind === "highlight" ? "Coret" : "Tandai"}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !composerComment.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1f8a4c] hover:bg-[#19733f] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 transition"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Simpan Catatan</span>
                </button>
              </div>
            </form>
          )}

          {/* List of Annotations */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {filteredAnnotations.length === 0 ? (
              <div className="rounded-xl border border-dashed border-subtle bg-surface/50 p-6 text-center text-xs text-secondary space-y-2">
                <MessageSquare className="w-7 h-7 mx-auto text-muted" />
                <p className="font-semibold text-main">
                  Belum ada catatan feedback
                </p>
                <p className="text-[11px] leading-relaxed">
                  {canCreateAnnotation
                    ? "Blok kalimat mana saja pada dokumen PDF di sebelah kiri untuk mulai menandai atau mencoret dengan keterangan."
                    : "Catatan dari supervisor akan muncul otomatis di sini."}
                </p>
              </div>
            ) : (
              filteredAnnotations.map((ann) => {
                const numberIndex =
                  annotations.findIndex((item) => item.id === ann.id) + 1;
                const isSelected = activeAnnotationId === ann.id;
                const isBusy = busyAnnotationId === ann.id;
                const canDelete =
                  currentUserRole === "owner" ||
                  ann.authorId === currentUserId;

                return (
                  <div
                    key={ann.id}
                    onClick={() => scrollToAnnotation(ann)}
                    className={`cursor-pointer rounded-xl border p-3 text-xs transition space-y-2 ${
                      isSelected
                        ? "border-accent bg-surface shadow-md ring-1 ring-accent/40"
                        : "border-subtle bg-surface/75 hover:bg-surface"
                    } ${ann.resolved ? "opacity-75" : ""}`}
                  >
                    {/* Card Header */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`flex h-5 min-w-[22px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shrink-0 ${
                            ann.resolved
                              ? "bg-emerald-600"
                              : ann.kind === "strikethrough"
                              ? "bg-rose-600"
                              : "bg-amber-500"
                          }`}
                        >
                          #{numberIndex}
                        </span>
                        <span className="truncate font-bold text-main">
                          {ann.authorName}
                        </span>
                        <span className="rounded bg-panel px-1.5 py-0.5 text-[10px] font-mono text-secondary shrink-0">
                          Hal. {ann.pageNumber}
                        </span>
                      </div>

                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleToggleResolved(ann)}
                          title={
                            ann.resolved
                              ? "Buka kembali catatan ini"
                              : "Tandai revisi selesai"
                          }
                          className={`rounded p-1 transition ${
                            ann.resolved
                              ? "bg-emerald-500/15 text-emerald-500"
                              : "text-secondary hover:bg-emerald-500/15 hover:text-emerald-500"
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteAnnotation(ann)}
                            title="Hapus catatan"
                            className="rounded p-1 text-secondary hover:bg-rose-500/15 hover:text-rose-500 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Anchored Quoted Sentence */}
                    <div
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] leading-relaxed ${
                        ann.kind === "strikethrough"
                          ? "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-200 line-through decoration-rose-500 decoration-2"
                          : "border-amber-500/25 bg-amber-400/20 text-main"
                      }`}
                    >
                      &ldquo;{ann.selectedText}&rdquo;
                    </div>

                    {/* Supervisor Comment */}
                    <p className="text-xs text-main whitespace-pre-wrap leading-relaxed">
                      {ann.comment}
                    </p>

                    <div className="flex items-center justify-between text-[10px] text-muted">
                      <span>
                        {new Date(ann.createdAt).toLocaleString("id-ID", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      <div
                        className="flex items-center gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {ann.resolved && (
                          <span className="font-semibold text-emerald-500">
                            ✓ Selesai
                          </span>
                        )}
                        {mode === "owner-panel" && onJumpToTextInEditor && (
                          <button
                            type="button"
                            onClick={() => onJumpToTextInEditor(ann.selectedText)}
                            className="rounded bg-accent/15 px-2 py-0.5 font-semibold text-accent hover:bg-accent/25 transition"
                          >
                            Cari di Editor
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Replies Thread */}
                    {ann.replies && ann.replies.length > 0 && (
                      <div className="space-y-1.5 border-t border-subtle pt-2">
                        {ann.replies.map((rep) => (
                          <div
                            key={rep.id}
                            className="rounded-lg bg-panel px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-semibold text-main">
                                {rep.authorName}
                              </span>
                              <span className="text-[9.5px] text-muted">
                                {new Date(rep.createdAt).toLocaleTimeString(
                                  "id-ID",
                                  { hour: "2-digit", minute: "2-digit" }
                                )}
                              </span>
                            </div>
                            <p className="mt-0.5 text-secondary whitespace-pre-wrap">
                              {rep.text}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Inline Reply Input */}
                    <div
                      className="flex items-center gap-1.5 pt-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="text"
                        value={replyDrafts[ann.id] ?? ""}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({
                            ...prev,
                            [ann.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            handleSendReply(ann);
                          }
                        }}
                        placeholder="Balas catatan ini..."
                        className="flex-1 rounded-lg border border-subtle bg-app px-2.5 py-1 text-[11px] text-main placeholder:text-muted focus:border-accent focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy || !(replyDrafts[ann.id] ?? "").trim()}
                        onClick={() => handleSendReply(ann)}
                        title="Kirim balasan"
                        className="rounded-lg bg-accent p-1.5 text-white hover:bg-accent-hover disabled:opacity-40 transition"
                      >
                        <Send className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

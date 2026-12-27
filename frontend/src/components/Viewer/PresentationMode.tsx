"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import {
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Eraser,
  EyeOff,
  Grid2x2,
  Highlighter,
  Loader2,
  Maximize2,
  Minimize2,
  MousePointer2,
  Pause,
  PenTool,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  StickyNote,
  Undo2,
  X,
} from "lucide-react";
import { extractBeamerFramesMeta } from "@/lib/beamerDetector";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

type PresenterTool = "pointer" | "laser" | "pen" | "highlighter" | "spotlight";

interface StrokePoint {
  x: number; // normalized [0..1]
  y: number; // normalized [0..1]
}

interface SlideStroke {
  tool: "pen" | "highlighter";
  color: string;
  width: number;
  points: StrokePoint[];
}

interface PresentationModeProps {
  isOpen: boolean;
  onClose: () => void;
  pdfUrl: string | null;
  projectName: string;
  fileName: string;
  texContent?: string;
  isCompiling: boolean;
  compileError?: string | null;
  onRecompile: () => void;
}

const PEN_COLORS = [
  { name: "Merah", value: "#ef4444" },
  { name: "Hijau", value: "#22c55e" },
  { name: "Biru", value: "#38bdf8" },
  { name: "Kuning", value: "#facc15" },
  { name: "Putih", value: "#ffffff" },
];

function formatStopwatch(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function PresentationMode({
  isOpen,
  onClose,
  pdfUrl,
  projectName,
  fileName,
  texContent,
  isCompiling,
  compileError,
  onRecompile,
}: PresentationModeProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const slideBoxRef = useRef<HTMLDivElement>(null);

  const [numPages, setNumPages] = useState<number>(0);
  const [currentSlide, setCurrentSlide] = useState<number>(1);
  const [pageAspect, setPageAspect] = useState<number>(16 / 9);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({
    w: 1120,
    h: 640,
  });

  // Interactive presenter tools
  const [activeTool, setActiveTool] = useState<PresenterTool>("pointer");
  const [penColor, setPenColor] = useState<string>("#ef4444");
  const [strokesBySlide, setStrokesBySlide] = useState<
    Record<number, SlideStroke[]>
  >({});
  const activeStrokeRef = useRef<SlideStroke | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);

  // Laser & Spotlight normalized cursor position
  const [cursorNorm, setCursorNorm] = useState<{ x: number; y: number } | null>(
    null
  );
  const [laserTrail, setLaserTrail] = useState<
    Array<{ x: number; y: number; id: number }>
  >([]);

  // Overlays & HUD
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isBlackout, setIsBlackout] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [customNotesBySlide, setCustomNotesBySlide] = useState<
    Record<number, string>
  >({});

  // Presenter stopwatch
  const [timerRunning, setTimerRunning] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);

  const framesMeta = useMemo(
    () => extractBeamerFramesMeta(texContent),
    [texContent]
  );

  // Auto-trigger compile when opened without a PDF yet
  const autoCompileTriggeredRef = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      autoCompileTriggeredRef.current = false;
      return;
    }
    if (!pdfUrl && !isCompiling && !autoCompileTriggeredRef.current) {
      autoCompileTriggeredRef.current = true;
      onRecompile();
    }
  }, [isOpen, pdfUrl, isCompiling, onRecompile]);

  // Measure available stage area for crisp fit-to-screen PDF scaling
  useEffect(() => {
    if (!isOpen || !stageRef.current) return;
    const el = stageRef.current;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({
        w: Math.max(320, rect.width - 36),
        h: Math.max(240, rect.height - 28),
      });
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, [isOpen, showNotes]);

  // Compute exact rendered slide pixel dimensions preserving Beamer aspect ratio
  const fittedSlide = useMemo(() => {
    const maxW = stageSize.w;
    const maxH = stageSize.h;
    let w = maxW;
    let h = w / pageAspect;
    if (h > maxH) {
      h = maxH;
      w = h * pageAspect;
    }
    return {
      width: Math.max(280, Math.floor(w)),
      height: Math.max(180, Math.floor(h)),
    };
  }, [stageSize, pageAspect]);

  // Presenter timer ticker
  useEffect(() => {
    if (!isOpen || !timerRunning) return;
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [isOpen, timerRunning]);

  // Fullscreen sync
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement && rootRef.current) {
        await rootRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore browser fullscreen restriction
    }
  }, []);

  const goNext = useCallback(() => {
    setIsBlackout(false);
    setCurrentSlide((prev) =>
      numPages > 0 ? Math.min(numPages, prev + 1) : prev
    );
  }, [numPages]);

  const goPrev = useCallback(() => {
    setIsBlackout(false);
    setCurrentSlide((prev) => Math.max(1, prev - 1));
  }, []);

  // Keyboard shortcuts for smooth presentation control
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT")
      ) {
        if (e.key === "Escape") target.blur();
        return;
      }

      if (
        e.key === "ArrowRight" ||
        e.key === "PageDown" ||
        e.key === " " ||
        e.key === "Enter"
      ) {
        e.preventDefault();
        goNext();
      } else if (
        e.key === "ArrowLeft" ||
        e.key === "PageUp" ||
        e.key === "Backspace"
      ) {
        e.preventDefault();
        goPrev();
      } else if (e.key === "Home") {
        e.preventDefault();
        setCurrentSlide(1);
      } else if (e.key === "End" && numPages > 0) {
        e.preventDefault();
        setCurrentSlide(numPages);
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (isBlackout) setIsBlackout(false);
        else if (showGrid) setShowGrid(false);
        else if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          onClose();
        }
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        setIsBlackout((v) => !v);
      } else if (e.key.toLowerCase() === "g" || e.key.toLowerCase() === "t") {
        e.preventDefault();
        setShowGrid((v) => !v);
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        setShowNotes((v) => !v);
      } else if (e.key.toLowerCase() === "l") {
        e.preventDefault();
        setActiveTool((t) => (t === "laser" ? "pointer" : "laser"));
      } else if (e.key.toLowerCase() === "p") {
        e.preventDefault();
        setActiveTool((t) => (t === "pen" ? "pointer" : "pen"));
      } else if (e.key.toLowerCase() === "h") {
        e.preventDefault();
        setActiveTool((t) => (t === "highlighter" ? "pointer" : "highlighter"));
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        setActiveTool((t) => (t === "spotlight" ? "pointer" : "spotlight"));
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, goNext, goPrev, numPages, isBlackout, showGrid, onClose, toggleFullscreen]);

  // Redraw ink strokes on the HTML5 overlay canvas whenever slide/strokes/size change
  const redrawCanvas = useCallback(
    (extraStroke?: SlideStroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const w = fittedSlide.width;
      const h = fittedSlide.height;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const list = [...(strokesBySlide[currentSlide] ?? [])];
      if (extraStroke) list.push(extraStroke);

      for (const stroke of list) {
        if (stroke.points.length < 2) continue;
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.width;
        ctx.globalAlpha = stroke.tool === "highlighter" ? 0.36 : 0.94;
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x * w, stroke.points[0].y * h);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
        }
        ctx.stroke();
        ctx.restore();
      }
    },
    [currentSlide, fittedSlide.height, fittedSlide.width, strokesBySlide]
  );

  useEffect(() => {
    redrawCanvas(activeStrokeRef.current);
  }, [redrawCanvas]);

  const getNormalizedPoint = (
    e: React.PointerEvent<HTMLDivElement>
  ): StrokePoint | null => {
    const box = slideBoxRef.current;
    if (!box) return null;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTool === "pen" || activeTool === "highlighter") {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = getNormalizedPoint(e);
      if (!pt) return;
      const stroke: SlideStroke = {
        tool: activeTool,
        color: activeTool === "highlighter" ? "#fde047" : penColor,
        width: activeTool === "highlighter" ? 20 : 3.5,
        points: [pt],
      };
      activeStrokeRef.current = stroke;
      setIsDrawing(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    if (activeTool === "laser" || activeTool === "spotlight") {
      setCursorNorm(pt);
      if (activeTool === "laser") {
        const id = Date.now() + Math.random();
        setLaserTrail((prev) => [...prev.slice(-10), { ...pt, id }]);
      }
    }

    if (isDrawing && activeStrokeRef.current) {
      activeStrokeRef.current.points.push(pt);
      redrawCanvas(activeStrokeRef.current);
    }
  };

  const handlePointerUp = () => {
    if (isDrawing && activeStrokeRef.current) {
      const finished = activeStrokeRef.current;
      activeStrokeRef.current = null;
      setIsDrawing(false);
      if (finished.points.length >= 2) {
        setStrokesBySlide((prev) => ({
          ...prev,
          [currentSlide]: [...(prev[currentSlide] ?? []), finished],
        }));
      }
    }
  };

  const handleUndoStroke = () => {
    setStrokesBySlide((prev) => {
      const list = prev[currentSlide] ?? [];
      if (list.length === 0) return prev;
      return { ...prev, [currentSlide]: list.slice(0, -1) };
    });
  };

  const handleClearSlideStrokes = () => {
    setStrokesBySlide((prev) => ({ ...prev, [currentSlide]: [] }));
  };

  const handleSlideClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== "pointer") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    if (relX < 0.28) goPrev();
    else if (relX > 0.72) goNext();
  };

  if (!isOpen) return null;

  const currentStrokes = strokesBySlide[currentSlide] ?? [];
  const progressPct =
    numPages > 0 ? Math.round((currentSlide / numPages) * 100) : 0;
  const activeFrameMeta = framesMeta[currentSlide - 1];

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex flex-col bg-[#0b0f14] text-slate-100 select-none"
    >
      {/* Top Floating Presenter Header */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#111722]/95 px-4 gap-3 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1f8a4c] text-white shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-xs font-bold text-white">
                {projectName}
              </span>
              <span className="rounded bg-emerald-500/20 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 shrink-0">
                Mode Presentasi
              </span>
            </div>
            <p className="truncate text-[10.5px] text-slate-400 font-mono">
              {fileName}
              {activeFrameMeta?.title ? ` — ${activeFrameMeta.title}` : ""}
            </p>
          </div>
        </div>

        {/* Center Stopwatch Timer */}
        <div className="hidden md:flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs">
          <Clock className="w-3.5 h-3.5 text-emerald-400" />
          <span className="font-mono font-bold tracking-wider text-white">
            {formatStopwatch(elapsedSec)}
          </span>
          <button
            type="button"
            onClick={() => setTimerRunning((r) => !r)}
            title={timerRunning ? "Jeda timer" : "Lanjutkan timer"}
            className="rounded p-0.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
          >
            {timerRunning ? (
              <Pause className="w-3 h-3" />
            ) : (
              <Play className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setElapsedSec(0)}
            title="Reset timer ke 00:00"
            className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onRecompile}
            disabled={isCompiling}
            title="Compile ulang slide Beamer terbaru"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50 transition"
          >
            {isCompiling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span className="hidden sm:inline">Recompile</span>
          </button>

          <button
            type="button"
            onClick={() => setShowNotes((v) => !v)}
            title="Catatan Pembicara / Speaker Notes (N)"
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              showNotes
                ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
            }`}
          >
            <StickyNote className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Notes</span>
          </button>

          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title="Ikhtisar Semua Slide (G)"
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              showGrid
                ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Slides</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            title="Layar Penuh / Fullscreen (F)"
            className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-200 hover:bg-white/10 transition"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
              }
              onClose();
            }}
            title="Keluar Mode Presentasi (Esc)"
            className="inline-flex items-center gap-1 rounded-lg bg-rose-600/90 hover:bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white transition"
          >
            <X className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Keluar</span>
          </button>
        </div>
      </header>

      {/* Main Stage + Optional Speaker Notes Panel */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Slide Canvas Stage */}
        <div
          ref={stageRef}
          className="relative flex flex-1 items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_center,#172030_0%,#0b0f14_75%)] p-3"
        >
          {!pdfUrl ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#121925] p-8 text-center max-w-md shadow-2xl">
              {isCompiling ? (
                <>
                  <Loader2 className="w-9 h-9 animate-spin text-emerald-400 mb-3" />
                  <h3 className="text-sm font-bold text-white">
                    Mengompilasi Slide Presentasi...
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-400">
                    Sedang merender file LaTeX Beamer Anda menjadi slide PDF
                    resolusi tinggi.
                  </p>
                </>
              ) : (
                <>
                  <Sparkles className="w-9 h-9 text-emerald-400 mb-3" />
                  <h3 className="text-sm font-bold text-white">
                    Slide Belum Dikompilasi
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-400">
                    {compileError
                      ? compileError.slice(0, 260)
                      : "Klik tombol di bawah untuk mengompilasi presentasi Beamer Anda."}
                  </p>
                  <button
                    type="button"
                    onClick={onRecompile}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1f8a4c] hover:bg-[#19733f] px-4 py-2 text-xs font-semibold text-white transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Compile Sekarang</span>
                  </button>
                </>
              )}
            </div>
          ) : (
            <div
              ref={slideBoxRef}
              onClick={handleSlideClick}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={() => {
                setCursorNorm(null);
                handlePointerUp();
              }}
              style={{
                width: fittedSlide.width,
                height: fittedSlide.height,
                cursor:
                  activeTool === "laser"
                    ? "none"
                    : activeTool === "pen" || activeTool === "highlighter"
                    ? "crosshair"
                    : activeTool === "spotlight"
                    ? "none"
                    : "default",
              }}
              className="relative overflow-hidden rounded-lg bg-white shadow-[0_24px_70px_rgba(0,0,0,0.65)] ring-1 ring-white/15"
            >
              <Document
                file={pdfUrl}
                onLoadSuccess={({ numPages: total }) => {
                  setNumPages(total);
                  setCurrentSlide((curr) => Math.min(Math.max(1, curr), total));
                }}
                loading={
                  <div className="flex h-full w-full items-center justify-center bg-[#121925] text-xs text-slate-300 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                    <span>Memuat slide...</span>
                  </div>
                }
              >
                <Page
                  pageNumber={currentSlide}
                  width={fittedSlide.width}
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                  onLoadSuccess={(page) => {
                    if (page.originalWidth && page.originalHeight) {
                      setPageAspect(page.originalWidth / page.originalHeight);
                    }
                  }}
                />
              </Document>

              {/* Interactive Drawing Canvas Overlay */}
              <canvas
                ref={canvasRef}
                style={{
                  width: fittedSlide.width,
                  height: fittedSlide.height,
                }}
                className="pointer-events-none absolute inset-0 z-10"
              />

              {/* Interactive Spotlight Overlay */}
              {activeTool === "spotlight" && cursorNorm && (
                <div
                  className="pointer-events-none absolute inset-0 z-20 transition-opacity"
                  style={{
                    background: `radial-gradient(circle 115px at ${
                      cursorNorm.x * 100
                    }% ${
                      cursorNorm.y * 100
                    }%, transparent 0%, transparent 65%, rgba(6, 10, 18, 0.72) 100%)`,
                  }}
                />
              )}

              {/* Interactive Red Laser Pointer + Fading Trail */}
              {activeTool === "laser" && (
                <div className="pointer-events-none absolute inset-0 z-30">
                  {laserTrail.map((pt, i) => {
                    const opacity = ((i + 1) / laserTrail.length) * 0.45;
                    const size = 6 + (i / laserTrail.length) * 6;
                    return (
                      <div
                        key={pt.id}
                        style={{
                          left: `${pt.x * 100}%`,
                          top: `${pt.y * 100}%`,
                          width: size,
                          height: size,
                          opacity,
                        }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500 blur-[1px]"
                      />
                    );
                  })}
                  {cursorNorm && (
                    <div
                      style={{
                        left: `${cursorNorm.x * 100}%`,
                        top: `${cursorNorm.y * 100}%`,
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 h-3.5 w-3.5 rounded-full bg-red-500 shadow-[0_0_14px_4px_rgba(239,68,68,0.95)] ring-2 ring-white/80"
                    />
                  )}
                </div>
              )}

              {/* Subtle Side Click Zones when in Pointer Mode */}
              {activeTool === "pointer" && numPages > 1 && (
                <>
                  {currentSlide > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        goPrev();
                      }}
                      title="Slide sebelumnya (←)"
                      className="group absolute left-2 top-1/2 z-20 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/25 text-white/70 opacity-0 hover:opacity-100 hover:bg-black/60 hover:text-white transition"
                    >
                      <ChevronLeft className="w-6 h-6" />
                    </button>
                  )}
                  {currentSlide < numPages && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        goNext();
                      }}
                      title="Slide berikutnya (→ / Spasi)"
                      className="group absolute right-2 top-1/2 z-20 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/25 text-white/70 opacity-0 hover:opacity-100 hover:bg-black/60 hover:text-white transition"
                    >
                      <ChevronRight className="w-6 h-6" />
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* Blackout Screen Overlay (B) */}
          {isBlackout && (
            <div
              onClick={() => setIsBlackout(false)}
              className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-black text-slate-500 cursor-pointer"
            >
              <EyeOff className="w-8 h-8 mb-2 opacity-50" />
              <p className="text-xs">
                Layar digelapkan sementara — klik atau tekan{" "}
                <kbd className="rounded border border-slate-700 px-1.5 py-0.5 text-slate-300">
                  B
                </kbd>{" "}
                untuk kembali
              </p>
            </div>
          )}

          {/* Slide Overview Grid Overlay (G) */}
          {showGrid && pdfUrl && numPages > 0 && (
            <div className="absolute inset-0 z-40 overflow-y-auto bg-[#0b0f14]/95 p-6 backdrop-blur-md">
              <div className="mx-auto max-w-6xl space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">
                    Semua Slide ({numPages}) — Klik untuk melompat
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowGrid(false)}
                    className="rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-xs text-slate-200 hover:bg-white/10"
                  >
                    Tutup (Esc)
                  </button>
                </div>

                <Document file={pdfUrl}>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                    {Array.from({ length: numPages }, (_, i) => i + 1).map(
                      (pageNum) => {
                        const isActive = pageNum === currentSlide;
                        const meta = framesMeta[pageNum - 1];
                        return (
                          <button
                            key={pageNum}
                            type="button"
                            onClick={() => {
                              setCurrentSlide(pageNum);
                              setShowGrid(false);
                            }}
                            className={`group overflow-hidden rounded-xl border text-left transition ${
                              isActive
                                ? "border-emerald-400 ring-2 ring-emerald-400/50 bg-emerald-500/10"
                                : "border-white/10 bg-[#121925] hover:border-white/30"
                            }`}
                          >
                            <div className="flex items-center justify-center bg-white overflow-hidden">
                              <Page
                                pageNumber={pageNum}
                                width={250}
                                renderTextLayer={false}
                                renderAnnotationLayer={false}
                              />
                            </div>
                            <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px]">
                              <span className="truncate text-slate-200 font-medium">
                                {meta?.title || `Slide ${pageNum}`}
                              </span>
                              <span className="font-mono text-emerald-400 font-bold shrink-0 ml-2">
                                #{pageNum}
                              </span>
                            </div>
                          </button>
                        );
                      }
                    )}
                  </div>
                </Document>
              </div>
            </div>
          )}
        </div>

        {/* Optional Right Speaker Notes Drawer (N) */}
        {showNotes && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-white/10 bg-[#111722] p-4 gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                <StickyNote className="w-4 h-4" />
                <span>Catatan Pembicara — Slide {currentSlide}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowNotes(false)}
                className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {activeFrameMeta?.notes && activeFrameMeta.notes.length > 0 ? (
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-100 whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-amber-400">
                  Dari \note&#123;...&#125; LaTeX
                </div>
                {activeFrameMeta.notes.join("\n\n")}
              </div>
            ) : (
              <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-[11px] text-slate-400 leading-relaxed">
                Belum ada <code className="text-amber-300">\note&#123;...&#125;</code>{" "}
                pada frame ini. Anda dapat menambahkan catatan cepat di bawah
                untuk panduan berbicara.
              </div>
            )}

            <div className="flex-1 flex flex-col gap-1.5">
              <label className="text-[11px] font-semibold text-slate-300">
                Catatan Cepat Slide {currentSlide}
              </label>
              <textarea
                value={customNotesBySlide[currentSlide] ?? ""}
                onChange={(e) =>
                  setCustomNotesBySlide((prev) => ({
                    ...prev,
                    [currentSlide]: e.target.value,
                  }))
                }
                placeholder="Tulis poin pembicaraan untuk slide ini..."
                className="flex-1 resize-none rounded-xl border border-white/10 bg-[#0b0f14] p-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none leading-relaxed"
              />
            </div>

            <div className="rounded-lg border border-white/10 bg-white/5 p-2.5 text-[10.5px] text-slate-400 space-y-1">
              <div className="font-semibold text-slate-200">
                Pintasan Keyboard:
              </div>
              <div className="grid grid-cols-2 gap-1">
                <span>← / → / Spasi: Slide</span>
                <span>L: Laser Pointer</span>
                <span>P: Pena Coretan</span>
                <span>H: Highlighter</span>
                <span>S: Spotlight</span>
                <span>B: Layar Gelap</span>
                <span>G: Grid Slide</span>
                <span>F: Fullscreen</span>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Interactive Presenter Toolbar */}
      <footer className="relative flex h-14 shrink-0 items-center justify-between border-t border-white/10 bg-[#111722]/95 px-4 gap-3 backdrop-blur-md">
        {/* Progress bar at very top of footer */}
        <div className="absolute inset-x-0 top-0 h-0.5 bg-white/10">
          <div
            style={{ width: `${progressPct}%` }}
            className="h-full bg-emerald-400 transition-all duration-300"
          />
        </div>

        {/* Left: Slide Navigation */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={goPrev}
            disabled={currentSlide <= 1}
            title="Slide sebelumnya (←)"
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-35 transition"
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Prev</span>
          </button>

          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0b0f14] px-3 py-1.5 text-xs font-mono">
            <span className="font-bold text-emerald-400">{currentSlide}</span>
            <span className="text-slate-500">/</span>
            <span className="text-slate-300">{numPages || "—"}</span>
          </div>

          <button
            type="button"
            onClick={goNext}
            disabled={numPages === 0 || currentSlide >= numPages}
            title="Slide berikutnya (→ / Spasi)"
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-35 transition"
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Center: Interactive Presentation Tools */}
        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0b0f14] p-1">
          <button
            type="button"
            onClick={() => setActiveTool("pointer")}
            title="Mode Pointer Normal (Klik kiri/kanan slide untuk navigasi)"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              activeTool === "pointer"
                ? "bg-[#1f8a4c] text-white"
                : "text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <MousePointer2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Pointer</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setActiveTool((t) => (t === "laser" ? "pointer" : "laser"))
            }
            title="Laser Pointer Merah Interaktif (L)"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              activeTool === "laser"
                ? "bg-red-600 text-white"
                : "text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Circle className="w-3.5 h-3.5 fill-current" />
            <span className="hidden lg:inline">Laser</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setActiveTool((t) => (t === "pen" ? "pointer" : "pen"))
            }
            title="Pena Coretan Langsung di Slide (P)"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              activeTool === "pen"
                ? "bg-sky-600 text-white"
                : "text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Pena</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setActiveTool((t) =>
                t === "highlighter" ? "pointer" : "highlighter"
              )
            }
            title="Stabilo / Highlighter Slide (H)"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              activeTool === "highlighter"
                ? "bg-amber-500 text-slate-950 font-semibold"
                : "text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Highlighter className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Stabilo</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setActiveTool((t) =>
                t === "spotlight" ? "pointer" : "spotlight"
              )
            }
            title="Sorot Fokus / Spotlight (S)"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              activeTool === "spotlight"
                ? "bg-violet-600 text-white"
                : "text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Spotlight</span>
          </button>

          {/* Color swatches when Pen is active */}
          {activeTool === "pen" && (
            <div className="ml-1 flex items-center gap-1 border-l border-white/15 pl-2">
              {PEN_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setPenColor(c.value)}
                  title={`Warna ${c.name}`}
                  style={{ backgroundColor: c.value }}
                  className={`h-4 w-4 rounded-full transition ${
                    penColor === c.value
                      ? "ring-2 ring-white scale-110"
                      : "opacity-75 hover:opacity-100"
                  }`}
                />
              ))}
            </div>
          )}

          {/* Undo / Clear strokes */}
          {currentStrokes.length > 0 && (
            <div className="ml-1 flex items-center gap-0.5 border-l border-white/15 pl-1.5">
              <button
                type="button"
                onClick={handleUndoStroke}
                title="Undo coretan terakhir"
                className="rounded p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleClearSlideStrokes}
                title="Hapus semua coretan di slide ini"
                className="rounded p-1.5 text-rose-400 hover:bg-rose-500/15"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Right: Blackout Screen */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setIsBlackout((v) => !v)}
            title="Gelapkan Layar Sementara (B)"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              isBlackout
                ? "border-amber-400 bg-amber-500/20 text-amber-200"
                : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Blackout</span>
          </button>
        </div>
      </footer>
    </div>
  );
}

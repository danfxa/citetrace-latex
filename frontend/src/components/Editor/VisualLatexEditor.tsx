"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bold,
  BookOpen,
  Code2,
  FileCode2,
  Image as ImageIcon,
  Italic,
  List,
  ListOrdered,
  Omega,
  Redo2,
  Table2,
  Trash2,
  Underline,
  Undo2,
  X,
} from "lucide-react";
import { DetectedCitation, ProjectFile, ThemeMode } from "@/types/project";
import { BibEntrySummary } from "@/lib/citationParser";
import { KatexMath } from "@/lib/latexVisualRenderer";
import {
  buildBlockMathHtml,
  buildCitePillHtml,
  buildFigureBoxHtml,
  buildInlineMathHtml,
  buildTableBoxHtml,
  decodeAttr,
  encodeAttr,
  FigureProps,
  latexToWordHtml,
  WordDocMeta,
  wordHtmlToLatex,
} from "@/lib/latexWordConverter";

interface VisualLatexEditorProps {
  file: ProjectFile;
  bibEntries: BibEntrySummary[];
  projectImages: ProjectFile[];
  theme: ThemeMode;
  onChangeContent: (fileId: string, value: string) => void;
  onVerifyCitation: (citation: DetectedCitation, chosenKey?: string) => void;
  onSwitchToCode: () => void;
}

interface MathModalState {
  mode: "insert" | "edit";
  isBlock: boolean;
  envName: string;
  formula: string;
  label: string;
  targetEl?: HTMLElement | null;
}

interface FigureModalState {
  mode: "insert" | "edit";
  props: FigureProps;
  targetEl?: HTMLElement | null;
}

interface TableModalState {
  caption: string;
  rawLatex: string;
  targetEl: HTMLElement;
}

const DEFAULT_TABLE_LATEX = `\\begin{table}[htbp]
  \\centering
  \\caption{Ringkasan Hasil Pengujian}
  \\begin{tabular}{lcc}
    \\toprule
    Metode & Akurasi & Waktu (dtk) \\\\
    \\midrule
    Baseline & 84.2\\% & 1.4 \\\\
    Usulan & 93.6\\% & 0.8 \\\\
    \\bottomrule
  \\end{tabular}
\\end{table}`;

export default function VisualLatexEditor({
  file,
  bibEntries,
  projectImages,
  theme,
  onChangeContent,
  onVerifyCitation,
  onSwitchToCode,
}: VisualLatexEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const metaRef = useRef<WordDocMeta | null>(null);
  const lastEmittedLatexRef = useRef<string | null>(null);
  const activeFileIdRef = useRef<string>(file.id);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedRangeRef = useRef<Range | null>(null);

  const [currentStyle, setCurrentStyle] = useState<string>("p");
  const [wordStats, setWordStats] = useState({ words: 0, chars: 0 });

  // Clean popups for inserting/editing special academic elements
  const [isCiteMenuOpen, setIsCiteMenuOpen] = useState(false);
  const [citeSearch, setCiteSearch] = useState("");
  const [mathModal, setMathModal] = useState<MathModalState | null>(null);
  const [figureModal, setFigureModal] = useState<FigureModalState | null>(null);
  const [tableModal, setTableModal] = useState<TableModalState | null>(null);

  const isDark = theme === "soft-dark";

  const updateWordStats = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const text = (el.innerText || "").trim();
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    setWordStats({ words, chars: text.length });
  }, []);

  // Hydrate continuous Word canvas ONLY on file switch or external LaTeX change (ZERO cursor jumps!)
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;

    const incoming = file.content ?? "";
    const switchedFile = activeFileIdRef.current !== file.id;

    if (!switchedFile && incoming === lastEmittedLatexRef.current) {
      return;
    }

    activeFileIdRef.current = file.id;
    const { html, meta } = latexToWordHtml(incoming);
    metaRef.current = meta;
    lastEmittedLatexRef.current = incoming;
    el.innerHTML = html;
    updateWordStats();
  }, [file.id, file.content, updateWordStats]);

  // Serialize DOM back to lossless LaTeX
  const flushToLatex = useCallback(() => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const el = editorRef.current;
    const meta = metaRef.current;
    if (!el || !meta) return;

    const serialized = wordHtmlToLatex(el, meta);
    if (serialized !== lastEmittedLatexRef.current) {
      lastEmittedLatexRef.current = serialized;
      onChangeContent(file.id, serialized);
    }
    updateWordStats();
  }, [file.id, onChangeContent, updateWordStats]);

  const scheduleSyncToLatex = useCallback(() => {
    updateWordStats();
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      flushToLatex();
    }, 180);
  }, [flushToLatex, updateWordStats]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, []);

  // Save/restore selection range so opening a modal or toolbar dropdown inserts at the exact caret!
  const captureSelection = useCallback(() => {
    const sel = window.getSelection();
    const el = editorRef.current;
    if (!sel || sel.rangeCount === 0 || !el) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();

      // Detect active block style (Normal / H1 / H2 / H3) for Word style dropdown
      let node: Node | null = range.startContainer;
      while (node && node !== el) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const tag = (node as HTMLElement).tagName.toLowerCase();
          if (tag === "h2" || tag === "h3" || tag === "h4" || tag === "p") {
            setCurrentStyle(tag);
            break;
          }
        }
        node = node.parentNode;
      }
    }
  }, []);

  const restoreSelection = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel) return;
    if (
      savedRangeRef.current &&
      el.contains(savedRangeRef.current.commonAncestorContainer)
    ) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    } else {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }, []);

  const insertHtmlAtCursor = useCallback(
    (htmlString: string) => {
      restoreSelection();
      document.execCommand("insertHTML", false, htmlString);
      captureSelection();
      flushToLatex();
    },
    [restoreSelection, captureSelection, flushToLatex]
  );

  const execWordCommand = (cmd: string, value?: string) => {
    restoreSelection();
    document.execCommand(cmd, false, value);
    captureSelection();
    flushToLatex();
  };

  const applyHeadingStyle = (tag: string) => {
    setCurrentStyle(tag);
    restoreSelection();
    document.execCommand("formatBlock", false, `<${tag}>`);
    captureSelection();
    flushToLatex();
  };

  const wrapSelectionWithCode = () => {
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const text = sel.toString() || "kode";
    document.execCommand(
      "insertHTML",
      false,
      `<code>${text.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</code>`
    );
    flushToLatex();
  };

  // Strip external messy HTML on paste so the document stays clean like Word "Keep Text Only"
  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const plain = e.clipboardData.getData("text/plain");
    if (!plain) return;
    const lines = plain.split(/\r?\n\r?\n/);
    if (lines.length <= 1) {
      document.execCommand("insertText", false, plain);
    } else {
      const html = lines
        .map(
          (p) =>
            `<p>${p
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;")
              .replace(/\r?\n/g, " ")}</p>`
        )
        .join("");
      document.execCommand("insertHTML", false, html);
    }
    scheduleSyncToLatex();
  };

  // Handle clicks on interactive pills inside the continuous Word paper
  const handlePaperClick = (e: React.MouseEvent<HTMLDivElement>) => {
    captureSelection();
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // 1. Click Citation pill -> trigger AI Citation Verification
    const citeEl = target.closest(
      "[data-latex-cite-keys]"
    ) as HTMLElement | null;
    if (citeEl) {
      e.preventDefault();
      e.stopPropagation();
      const keys = decodeAttr(citeEl.dataset.latexCiteKeys)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (keys.length > 0) {
        const paraEl = citeEl.closest("p, li, blockquote, div") as HTMLElement | null;
        const sentence = (paraEl?.innerText || citeEl.innerText || "").trim();
        onVerifyCitation(
          {
            sentence,
            citationKeys: keys,
            activeKey: keys[0],
            startOffset: 0,
            endOffset: sentence.length,
            lineNumber: 1,
          },
          keys[0]
        );
      }
      return;
    }

    // 2. Click Inline or Block KaTeX Math -> open live KaTeX Math Editor
    const mathEl = target.closest("[data-latex-math]") as HTMLElement | null;
    if (mathEl) {
      e.preventDefault();
      e.stopPropagation();
      const isBlock = Boolean(mathEl.dataset.latexEnv);
      setMathModal({
        mode: "edit",
        isBlock,
        envName: mathEl.dataset.latexEnv || "equation",
        formula: decodeAttr(mathEl.dataset.latexMath),
        label: decodeAttr(mathEl.dataset.latexLabel),
        targetEl: mathEl,
      });
      return;
    }

    // 3. Click Figure Bounding Box -> open Figure Editor
    const figEl = target.closest("[data-latex-figure]") as HTMLElement | null;
    if (figEl) {
      e.preventDefault();
      e.stopPropagation();
      try {
        const parsed = JSON.parse(
          decodeAttr(figEl.dataset.latexFigure)
        ) as FigureProps;
        setFigureModal({
          mode: "edit",
          props: parsed,
          targetEl: figEl,
        });
      } catch {
        // Ignore
      }
      return;
    }

    // 4. Click Table Box -> open Table Editor
    const tabEl = target.closest(
      "[data-latex-table-raw]"
    ) as HTMLElement | null;
    if (tabEl) {
      e.preventDefault();
      e.stopPropagation();
      setTableModal({
        caption: decodeAttr(tabEl.dataset.latexTableCaption),
        rawLatex: decodeAttr(tabEl.dataset.latexTableRaw),
        targetEl: tabEl,
      });
    }
  };

  const filteredBib = useMemo(() => {
    const q = citeSearch.trim().toLowerCase();
    if (!q) return bibEntries.slice(0, 30);
    return bibEntries
      .filter(
        (b) =>
          b.key.toLowerCase().includes(q) ||
          (b.title && b.title.toLowerCase().includes(q)) ||
          (b.author && b.author.toLowerCase().includes(q))
      )
      .slice(0, 30);
  }, [bibEntries, citeSearch]);

  const handleCommitMathModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mathModal) return;
    const cleanedFormula = mathModal.formula.trim();
    if (!cleanedFormula) return;

    const newHtml = mathModal.isBlock
      ? buildBlockMathHtml(
          cleanedFormula,
          mathModal.envName || "equation",
          mathModal.label.trim()
        )
      : buildInlineMathHtml(cleanedFormula);

    if (mathModal.mode === "edit" && mathModal.targetEl) {
      const wrapper = document.createElement("div");
      wrapper.innerHTML = newHtml;
      const replacement = wrapper.firstElementChild;
      if (replacement) {
        mathModal.targetEl.replaceWith(replacement);
        flushToLatex();
      }
    } else {
      insertHtmlAtCursor(
        mathModal.isBlock ? `${newHtml}<p><br></p>` : `&nbsp;${newHtml}&nbsp;`
      );
    }
    setMathModal(null);
  };

  const handleCommitFigureModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!figureModal) return;
    const newHtml = buildFigureBoxHtml(figureModal.props);
    if (figureModal.mode === "edit" && figureModal.targetEl) {
      const wrapper = document.createElement("div");
      wrapper.innerHTML = newHtml;
      const replacement = wrapper.firstElementChild;
      if (replacement) {
        figureModal.targetEl.replaceWith(replacement);
        flushToLatex();
      }
    } else {
      insertHtmlAtCursor(`${newHtml}<p><br></p>`);
    }
    setFigureModal(null);
  };

  const handleCommitTableModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tableModal) return;
    const newHtml = buildTableBoxHtml(
      tableModal.rawLatex,
      tableModal.caption,
      1,
      new Map()
    );
    const wrapper = document.createElement("div");
    wrapper.innerHTML = newHtml;
    const replacement = wrapper.firstElementChild;
    if (replacement) {
      tableModal.targetEl.replaceWith(replacement);
      flushToLatex();
    }
    setTableModal(null);
  };

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-app">
      {/* Microsoft Word–Style Continuous Ribbon Toolbar */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-1.5 border-b border-subtle bg-panel px-2.5 py-1.5 text-xs select-none">
        <div className="flex flex-wrap items-center gap-1">
          {/* Style Selector: Normal / Heading 1 / Heading 2 / Heading 3 */}
          <select
            value={currentStyle}
            onChange={(e) => applyHeadingStyle(e.target.value)}
            title="Gaya paragraf / judul (seperti Styles di Microsoft Word)"
            className="h-7 rounded border border-subtle bg-surface px-2 text-[11.5px] font-medium text-main focus:border-accent focus:outline-none"
          >
            <option value="p">Normal</option>
            <option value="h2">Heading 1 (Bab)</option>
            <option value="h3">Heading 2 (Sub-bab)</option>
            <option value="h4">Heading 3</option>
          </select>

          <div className="mx-0.5 h-4 w-px bg-subtle" />

          {/* Undo / Redo */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execWordCommand("undo")}
            title="Undo (Ctrl+Z)"
            className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execWordCommand("redo")}
            title="Redo (Ctrl+Y)"
            className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-subtle" />

          {/* Bold / Italic / Underline / Inline Code */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execWordCommand("bold")}
            title="Tebal / Bold (Ctrl+B)"
            className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execWordCommand("italic")}
            title="Miring / Italic (Ctrl+I)"
            className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execWordCommand("underline")}
            title="Garis Bawah / Underline (Ctrl+U)"
            className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
          >
            <Underline className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={wrapSelectionWithCode}
            title="Teks Monospace / Kode"
            className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
          >
            <Code2 className="w-3.5 h-3.5" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-subtle" />

          {/* Native Bullet & Numbered Lists */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execWordCommand("insertUnorderedList")}
            title="Daftar Poin (Bullet List)"
            className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execWordCommand("insertOrderedList")}
            title="Daftar Bernomor (Numbered List)"
            className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
          >
            <ListOrdered className="w-3.5 h-3.5" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-subtle" />

          {/* Insert Citation */}
          <div className="relative">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                captureSelection();
                setIsCiteMenuOpen((v) => !v);
              }}
              title="Sisipkan Sitasi dari .bib di posisi kursor"
              className="inline-flex items-center gap-1 rounded border border-cite/35 bg-cite-bg px-2 py-1 text-[11px] font-semibold text-cite hover:opacity-90 transition"
            >
              <BookOpen className="w-3 h-3" />
              <span>Sitasi</span>
            </button>

            {isCiteMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-72 rounded-xl border border-subtle bg-panel p-2 shadow-2xl z-40 space-y-2">
                <div className="flex items-center justify-between gap-1">
                  <input
                    type="text"
                    autoFocus
                    value={citeSearch}
                    onChange={(e) => setCiteSearch(e.target.value)}
                    placeholder="Cari kunci/judul .bib..."
                    className="flex-1 rounded-lg border border-subtle bg-surface px-2.5 py-1 text-xs text-main focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setIsCiteMenuOpen(false)}
                    className="rounded p-1 text-secondary hover:text-main"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="max-h-52 overflow-y-auto space-y-1">
                  {filteredBib.length === 0 ? (
                    <div className="p-2 text-[11px] text-muted text-center">
                      {citeSearch.trim() ? (
                        <button
                          type="button"
                          onClick={() => {
                            insertHtmlAtCursor(
                              `&nbsp;${buildCitePillHtml("cite", [
                                citeSearch.trim(),
                              ])}&nbsp;`
                            );
                            setIsCiteMenuOpen(false);
                            setCiteSearch("");
                          }}
                          className="rounded bg-accent px-2.5 py-1 text-white font-semibold"
                        >
                          Sisipkan [{citeSearch.trim()}]
                        </button>
                      ) : (
                        "Belum ada entri di file .bib"
                      )}
                    </div>
                  ) : (
                    filteredBib.map((entry) => (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => {
                          insertHtmlAtCursor(
                            `&nbsp;${buildCitePillHtml("cite", [
                              entry.key,
                            ])}&nbsp;`
                          );
                          setIsCiteMenuOpen(false);
                          setCiteSearch("");
                        }}
                        className="w-full rounded-lg px-2 py-1.5 text-left hover:bg-hover transition"
                      >
                        <div className="font-mono text-[11px] font-bold text-cite">
                          {entry.key}
                        </div>
                        {entry.title && (
                          <div className="truncate text-[10.5px] text-secondary">
                            {entry.title}
                          </div>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Insert Math (Inline / Block KaTeX) */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              captureSelection();
              setMathModal({
                mode: "insert",
                isBlock: false,
                envName: "equation",
                formula: "x^2 + y^2 = r^2",
                label: "",
              });
            }}
            title="Sisipkan Rumus Matematika (KaTeX)"
            className="inline-flex items-center gap-1 rounded border border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-main hover:bg-hover transition"
          >
            <Omega className="w-3 h-3 text-sky-500" />
            <span>Rumus</span>
          </button>

          {/* Insert Figure Bounding Box */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              captureSelection();
              setFigureModal({
                mode: "insert",
                props: {
                  imagePath: projectImages[0]?.folder
                    ? `${projectImages[0].folder}/${projectImages[0].name}`
                    : projectImages[0]?.name || "gambar.png",
                  width: "0.8\\textwidth",
                  caption: "Keterangan gambar",
                  label: `fig:${Date.now().toString(36).slice(-4)}`,
                  placement: "htbp",
                },
              });
            }}
            title="Sisipkan Gambar (Bounding Box)"
            className="inline-flex items-center gap-1 rounded border border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-main hover:bg-hover transition"
          >
            <ImageIcon className="w-3 h-3 text-emerald-500" />
            <span>Gambar</span>
          </button>

          {/* Insert Table */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              captureSelection();
              insertHtmlAtCursor(
                `${buildTableBoxHtml(
                  DEFAULT_TABLE_LATEX,
                  "Ringkasan Hasil Pengujian",
                  1,
                  new Map()
                )}<p><br></p>`
              );
            }}
            title="Sisipkan Tabel Akademik"
            className="inline-flex items-center gap-1 rounded border border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-main hover:bg-hover transition"
          >
            <Table2 className="w-3 h-3 text-indigo-400" />
            <span>Tabel</span>
          </button>
        </div>

        {/* Right Quick Switch to Code */}
        <button
          type="button"
          onClick={() => {
            flushToLatex();
            onSwitchToCode();
          }}
          title="Lihat kode LaTeX mentah"
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-secondary hover:bg-hover hover:text-main transition"
        >
          <FileCode2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Kode</span>
        </button>
      </div>

      {/* Scrollable Microsoft Word–Style Desk + Continuous White A4 Page */}
      <div
        className={`flex-1 overflow-y-auto px-4 py-6 sm:px-8 ${
          isDark ? "bg-[#1a222d]" : "bg-[#e5e2d9]"
        }`}
        onClick={(e) => {
          if (e.target === e.currentTarget && editorRef.current) {
            editorRef.current.focus();
          }
        }}
      >
        <div className="mx-auto w-full max-w-[816px] min-h-[1040px] rounded-sm bg-white px-10 py-12 sm:px-16 sm:py-14 shadow-[0_8px_32px_rgba(0,0,0,0.22)] ring-1 ring-black/10">
          <div
            ref={editorRef}
            contentEditable={true}
            suppressContentEditableWarning={true}
            spellCheck={true}
            onInput={scheduleSyncToLatex}
            onBlur={flushToLatex}
            onKeyUp={captureSelection}
            onMouseUp={captureSelection}
            onClick={handlePaperClick}
            onPaste={handlePaste}
            className="word-paper min-h-[900px]"
          />
        </div>
      </div>

      {/* Bottom Microsoft Word–Style Status Bar */}
      <div className="flex h-7 shrink-0 items-center justify-between border-t border-subtle bg-panel px-3 text-[11px] text-secondary select-none">
        <div className="flex items-center gap-3">
          <span>
            <strong className="text-main">{wordStats.words}</strong> kata
          </span>
          <span className="hidden sm:inline">
            {wordStats.chars} karakter
          </span>
        </div>
        <div className="truncate text-[10.5px] text-muted">
          Tulis langsung seperti Microsoft Word • Klik rumus/gambar/tabel untuk
          mengedit • Klik [sitasi] untuk AI Cek
        </div>
      </div>

      {/* Modal: Insert / Edit KaTeX Math Formula */}
      {mathModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCommitMathModal}
            className="w-full max-w-lg rounded-2xl border border-subtle bg-panel p-5 shadow-2xl space-y-4 text-main"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Omega className="w-4 h-4 text-sky-500" />
                <span>
                  {mathModal.mode === "edit"
                    ? "Edit Rumus Matematika"
                    : "Sisipkan Rumus Matematika"}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setMathModal(null)}
                className="rounded p-1 text-secondary hover:text-main"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live KaTeX Preview Box */}
            <div className="flex min-h-[68px] items-center justify-center rounded-xl border border-subtle bg-white px-4 py-3 text-slate-950">
              <KatexMath
                formula={mathModal.formula || "\\;"}
                displayMode={mathModal.isBlock}
              />
            </div>

            <div className="flex items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  checked={!mathModal.isBlock}
                  onChange={() =>
                    setMathModal((m) => (m ? { ...m, isBlock: false } : m))
                  }
                />
                <span>Di dalam kalimat (Inline)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  checked={mathModal.isBlock}
                  onChange={() =>
                    setMathModal((m) =>
                      m ? { ...m, isBlock: true, envName: "equation" } : m
                    )
                  }
                />
                <span>Persamaan terpisah (Display)</span>
              </label>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-secondary">
                Ekspresi Matematika (format LaTeX)
              </label>
              <textarea
                autoFocus
                rows={3}
                value={mathModal.formula}
                onChange={(e) =>
                  setMathModal((m) =>
                    m ? { ...m, formula: e.target.value } : m
                  )
                }
                placeholder="Contoh: \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}"
                className="w-full rounded-lg border border-subtle bg-surface p-2.5 font-mono text-xs text-main focus:border-accent focus:outline-none"
              />
            </div>

            {mathModal.isBlock && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-secondary">
                  Label Persamaan (opsional, untuk \eqref)
                </label>
                <input
                  type="text"
                  value={mathModal.label}
                  onChange={(e) =>
                    setMathModal((m) =>
                      m ? { ...m, label: e.target.value } : m
                    )
                  }
                  placeholder="Contoh: eq:utama"
                  className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 font-mono text-xs text-main focus:border-accent focus:outline-none"
                />
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              {mathModal.mode === "edit" && mathModal.targetEl ? (
                <button
                  type="button"
                  onClick={() => {
                    mathModal.targetEl?.remove();
                    flushToLatex();
                    setMathModal(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus Rumus</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMathModal(null)}
                  className="rounded-lg border border-subtle px-3 py-1.5 text-xs font-medium text-secondary hover:bg-hover"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1f8a4c] hover:bg-[#19733f] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Simpan Rumus
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Insert / Edit Figure Bounding Box */}
      {figureModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCommitFigureModal}
            className="w-full max-w-md rounded-2xl border border-subtle bg-panel p-5 shadow-2xl space-y-3.5 text-main"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-emerald-500" />
                <span>
                  {figureModal.mode === "edit"
                    ? "Edit Gambar (Bounding Box)"
                    : "Sisipkan Gambar"}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setFigureModal(null)}
                className="rounded p-1 text-secondary hover:text-main"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-secondary">
                Nama / Path File Gambar
              </label>
              {projectImages.length > 0 && (
                <select
                  value={figureModal.props.imagePath}
                  onChange={(e) =>
                    setFigureModal((m) =>
                      m
                        ? {
                            ...m,
                            props: { ...m.props, imagePath: e.target.value },
                          }
                        : m
                    )
                  }
                  className="mb-1.5 w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs text-main"
                >
                  {projectImages.map((img) => {
                    const p = img.folder ? `${img.folder}/${img.name}` : img.name;
                    return (
                      <option key={img.id} value={p}>
                        {p}
                      </option>
                    );
                  })}
                </select>
              )}
              <input
                type="text"
                required
                value={figureModal.props.imagePath}
                onChange={(e) =>
                  setFigureModal((m) =>
                    m
                      ? {
                          ...m,
                          props: { ...m.props, imagePath: e.target.value },
                        }
                      : m
                  )
                }
                placeholder="gambar/grafik.png"
                className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 font-mono text-xs text-main"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-secondary">
                  Lebar
                </label>
                <input
                  type="text"
                  value={figureModal.props.width}
                  onChange={(e) =>
                    setFigureModal((m) =>
                      m
                        ? { ...m, props: { ...m.props, width: e.target.value } }
                        : m
                    )
                  }
                  className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 font-mono text-xs text-main"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-secondary">
                  Label (opsional)
                </label>
                <input
                  type="text"
                  value={figureModal.props.label}
                  onChange={(e) =>
                    setFigureModal((m) =>
                      m
                        ? { ...m, props: { ...m.props, label: e.target.value } }
                        : m
                    )
                  }
                  placeholder="fig:hasil"
                  className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 font-mono text-xs text-main"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-secondary">
                Keterangan Gambar (Caption)
              </label>
              <input
                type="text"
                value={figureModal.props.caption}
                onChange={(e) =>
                  setFigureModal((m) =>
                    m
                      ? { ...m, props: { ...m.props, caption: e.target.value } }
                      : m
                  )
                }
                placeholder="Deskripsi singkat gambar..."
                className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs text-main"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              {figureModal.mode === "edit" && figureModal.targetEl ? (
                <button
                  type="button"
                  onClick={() => {
                    figureModal.targetEl?.remove();
                    flushToLatex();
                    setFigureModal(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus Gambar</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFigureModal(null)}
                  className="rounded-lg border border-subtle px-3 py-1.5 text-xs font-medium text-secondary hover:bg-hover"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1f8a4c] hover:bg-[#19733f] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Simpan Gambar
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit Table Caption / Source */}
      {tableModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCommitTableModal}
            className="w-full max-w-lg rounded-2xl border border-subtle bg-panel p-5 shadow-2xl space-y-3.5 text-main"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Table2 className="w-4 h-4 text-indigo-400" />
                <span>Edit Tabel</span>
              </h3>
              <button
                type="button"
                onClick={() => setTableModal(null)}
                className="rounded p-1 text-secondary hover:text-main"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-secondary">
                Judul / Caption Tabel
              </label>
              <input
                type="text"
                value={tableModal.caption}
                onChange={(e) =>
                  setTableModal((m) =>
                    m ? { ...m, caption: e.target.value } : m
                  )
                }
                className="w-full rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs text-main"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-secondary">
                Struktur Tabel LaTeX
              </label>
              <textarea
                rows={8}
                value={tableModal.rawLatex}
                onChange={(e) =>
                  setTableModal((m) =>
                    m ? { ...m, rawLatex: e.target.value } : m
                  )
                }
                className="w-full rounded-lg border border-subtle bg-surface p-2.5 font-mono text-[11.5px] text-main"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  tableModal.targetEl.remove();
                  flushToLatex();
                  setTableModal(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Tabel</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTableModal(null)}
                  className="rounded-lg border border-subtle px-3 py-1.5 text-xs font-medium text-secondary hover:bg-hover"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1f8a4c] hover:bg-[#19733f] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Simpan Tabel
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

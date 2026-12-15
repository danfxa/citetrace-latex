"use client";

import React, { useEffect, useRef, useState } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  FileCode2,
  FilePlus2,
  FileText,
  GripVertical,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import {
  DetectedCitation,
  EditorJumpLocation,
  ProjectFile,
  ThemeMode,
} from "@/types/project";
import { BibEntrySummary, extractCitationAtOffset } from "@/lib/citationParser";
import { registerLatexLanguage } from "@/lib/latexLanguage";

interface LatexEditorProps {
  file: ProjectFile | null;
  openTabs: ProjectFile[];
  bibEntries: BibEntrySummary[];
  theme: ThemeMode;
  targetNavigation?: EditorJumpLocation | null;
  onClearTargetNavigation?: () => void;
  mainDocumentFileId?: string | null;
  isVerifying: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onMovePaneLeft: () => void;
  onMovePaneRight: () => void;
  onSelectTab: (fileId: string) => void;
  onCloseTab: (fileId: string) => void;
  onCreateNewTex: () => void;
  onChangeContent: (fileId: string, value: string) => void;
  onVerifyCitation: (citation: DetectedCitation, chosenKey?: string) => void;
}

export default function LatexEditor({
  file,
  openTabs,
  bibEntries,
  theme,
  targetNavigation,
  onClearTargetNavigation,
  mainDocumentFileId,
  isVerifying,
  canMoveLeft,
  canMoveRight,
  onMovePaneLeft,
  onMovePaneRight,
  onSelectTab,
  onCloseTab,
  onCreateNewTex,
  onChangeContent,
  onVerifyCitation,
}: LatexEditorProps) {
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const editorContainerRef = useRef<HTMLDivElement>(null);
  const bibEntriesRef = useRef<BibEntrySummary[]>(bibEntries);
  const activeFileRef = useRef<ProjectFile | null>(file);

  // Guard against re-triggering the same navigation jump on subsequent keystrokes
  const handledNavRef = useRef<number | null>(null);
  // Track whether an edit originated internally from Monaco typing
  const isInternalEditRef = useRef<boolean>(false);
  const lastEmittedValueRef = useRef<Record<string, string>>({});

  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [detectedCitation, setDetectedCitation] =
    useState<DetectedCitation | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [snippetCopied, setSnippetCopied] = useState(false);

  const [floatingTop, setFloatingTop] = useState<number>(14);
  const [customPinnedPos, setCustomPinnedPos] = useState<{
    x: number;
    y: number;
  } | null>(null);

  const monacoTheme =
    theme === "warm-light" ? "citetrace-warm" : "citetrace-soft-dark";

  const updateFloatingPosition = (
    editor: Monaco.editor.IStandaloneCodeEditor
  ) => {
    const pos = editor.getPosition();
    if (!pos) return;
    const scrolled = editor.getScrolledVisiblePosition(pos);
    const layout = editor.getLayoutInfo();
    if (scrolled) {
      const targetTop =
        scrolled.top > 38
          ? scrolled.top - 32
          : scrolled.top + scrolled.height + 6;
      const clampedTop = Math.max(8, Math.min(layout.height - 40, targetTop));
      setFloatingTop((prev) =>
        Math.abs(prev - clampedTop) < 2 ? prev : clampedTop
      );
    }
  };

  // 1. One-shot citation navigation jump (only triggers when a new jump is requested)
  useEffect(() => {
    if (!targetNavigation || !editorRef.current) return;
    if (handledNavRef.current === targetNavigation.timestamp) return;

    if (file?.id === targetNavigation.fileId) {
      handledNavRef.current = targetNavigation.timestamp;
      const editor = editorRef.current;
      const monacoInstance = monacoRef.current;

      editor.revealLineInCenter(targetNavigation.lineNumber);
      editor.setPosition({
        lineNumber: targetNavigation.lineNumber,
        column: 1,
      });
      editor.focus();

      if (monacoInstance) {
        const decorations = editor.deltaDecorations(
          [],
          [
            {
              range: new monacoInstance.Range(
                targetNavigation.lineNumber,
                1,
                targetNavigation.lineNumber,
                1
              ),
              options: {
                isWholeLine: true,
                className: "bg-accent/20 border-l-4 border-accent",
              },
            },
          ]
        );
        setTimeout(() => {
          if (editorRef.current) {
            editorRef.current.deltaDecorations(decorations, []);
          }
        }, 2200);
      }

      onClearTargetNavigation?.();
    }
  }, [targetNavigation, file?.id, onClearTargetNavigation]);

  // 2. Synchronize external content changes (e.g. project switch, disk reload) without disturbing typing
  useEffect(() => {
    if (!file || !editorRef.current) return;
    const editor = editorRef.current;
    const model = editor.getModel();
    if (!model) return;

    // If change was caused by user typing inside Monaco, skip model update
    if (isInternalEditRef.current) {
      isInternalEditRef.current = false;
      return;
    }

    const incoming = file.content ?? "";
    const lastEmitted = lastEmittedValueRef.current[file.id];

    // If file content matches what Monaco already emitted, skip
    if (incoming === lastEmitted) return;

    // External change: update model value while preserving cursor
    const currentText = model.getValue();
    if (incoming !== currentText) {
      lastEmittedValueRef.current[file.id] = incoming;
      const pos = editor.getPosition();
      model.setValue(incoming);
      if (pos) {
        const lineCount = model.getLineCount();
        const line = Math.min(pos.lineNumber, lineCount);
        const maxCol = model.getLineMaxColumn(line);
        editor.setPosition({
          lineNumber: line,
          column: Math.min(pos.column, maxCol),
        });
      }
    }
  }, [file?.id, file?.content]);

  // 3. Reset citation detection only on file switch or kind change (NOT on every keystroke)
  useEffect(() => {
    activeFileRef.current = file;
    setSnippetCopied(false);
    if (!file || file.kind !== "tex") {
      setDetectedCitation(null);
    } else if (editorRef.current) {
      inspectCursorForCitation(editorRef.current, file);
    }
  }, [file?.id, file?.kind]);

  useEffect(() => {
    bibEntriesRef.current = bibEntries;
    if (monacoRef.current) {
      registerLatexLanguage(monacoRef.current, () => bibEntriesRef.current);
    }
  }, [bibEntries]);

  useEffect(() => {
    if (monacoRef.current) {
      monacoRef.current.editor.setTheme(monacoTheme);
    }
  }, [monacoTheme]);

  useEffect(() => {
    if (detectedCitation) {
      setSelectedKey(detectedCitation.activeKey);
    }
  }, [detectedCitation]);

  const inspectCursorForCitation = (
    editor: Monaco.editor.IStandaloneCodeEditor,
    currentFile: ProjectFile | null = activeFileRef.current
  ) => {
    const model = editor.getModel();
    const pos = editor.getPosition();
    if (!model || !pos) return;

    setCursorPos((prev) =>
      prev.line === pos.lineNumber && prev.col === pos.column
        ? prev
        : { line: pos.lineNumber, col: pos.column }
    );

    if (!currentFile || currentFile.kind !== "tex") {
      setDetectedCitation((prev) => (prev === null ? null : null));
      return;
    }

    const offset = model.getOffsetAt(pos);
    const citation = extractCitationAtOffset(
      model.getValue(),
      offset,
      pos.lineNumber
    );

    setDetectedCitation((prev) => {
      if (!prev && !citation) return null;
      if (
        prev &&
        citation &&
        prev.activeKey === citation.activeKey &&
        prev.sentence === citation.sentence &&
        prev.lineNumber === citation.lineNumber &&
        prev.citationKeys.join(",") === citation.citationKeys.join(",")
      ) {
        return prev;
      }
      return citation;
    });

    if (citation) {
      updateFloatingPosition(editor);
    }
  };

  const handleEditorChange = (newVal: string | undefined) => {
    const val = newVal ?? "";
    if (file) {
      isInternalEditRef.current = true;
      lastEmittedValueRef.current[file.id] = val;
      onChangeContent(file.id, val);
    }
  };

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    registerLatexLanguage(monaco, () => bibEntriesRef.current);
    monaco.editor.setTheme(monacoTheme);

    editor.onDidChangeCursorPosition(() => {
      inspectCursorForCitation(editor);
    });

    editor.onDidScrollChange(() => {
      updateFloatingPosition(editor);
    });

    editor.addAction({
      id: "citetrace.verifyCitationInSource",
      label: "AI Cek Sitasi di PDF Sumber",
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1.5,
      keybindings: [
        monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyV,
      ],
      run: (ed) => {
        const model = ed.getModel();
        const pos = ed.getPosition();
        if (!model || !pos) return;
        const offset = model.getOffsetAt(pos);
        const found = extractCitationAtOffset(
          model.getValue(),
          offset,
          pos.lineNumber
        );
        if (found) {
          onVerifyCitation(found, found.activeKey);
        }
      },
    });

    inspectCursorForCitation(editor);
  };

  const startDragPill = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editorContainerRef.current) return;

    const containerRect = editorContainerRef.current.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const initX = customPinnedPos
      ? customPinnedPos.x
      : Math.max(12, containerRect.width - 210);
    const initY = customPinnedPos ? customPinnedPos.y : floatingTop;

    const onMove = (ev: MouseEvent) => {
      const nx = Math.max(
        8,
        Math.min(containerRect.width - 150, initX + (ev.clientX - startX))
      );
      const ny = Math.max(
        8,
        Math.min(containerRect.height - 36, initY + (ev.clientY - startY))
      );
      setCustomPinnedPos({ x: nx, y: ny });
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const renderTabIcon = (kind: ProjectFile["kind"]) => {
    if (kind === "image") {
      return <ImageIcon className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;
    }
    if (kind === "asset-pdf") {
      return <FileText className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
    }
    if (kind === "bib") {
      return <BookOpen className="w-3.5 h-3.5 text-cite shrink-0" />;
    }
    return <FileCode2 className="w-3.5 h-3.5 text-accent shrink-0" />;
  };

  const isBinaryAsset =
    file?.kind === "image" || file?.kind === "asset-pdf";
  const language = file?.kind === "bib" ? "bibtex" : "latex";

  const latexFigureSnippet = file
    ? `\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{${
        file.folder ? `${file.folder}/${file.name}` : file.name
      }}\n  \\caption{Judul gambar}\n  \\label{fig:${file.name.replace(
        /\.[^.]+$/,
        ""
      )}}\n\\end{figure}`
    : "";

  return (
    <section className="relative flex h-full w-full flex-col bg-surface text-main">
      {/* Editor Tab Bar (Tombol Compile kini menyatu di panel Compiled PDF) */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-subtle bg-panel px-2 gap-2">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 flex-1 py-1">
          {openTabs.map((tab) => {
            const isTabActive = file?.id === tab.id;
            return (
              <div
                key={tab.id}
                onClick={() => onSelectTab(tab.id)}
                className={`group flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs cursor-pointer shrink-0 border transition ${
                  isTabActive
                    ? "bg-surface border-accent/50 text-main font-semibold shadow-sm"
                    : "bg-app/60 border-subtle text-secondary hover:bg-hover hover:text-main"
                }`}
              >
                {renderTabIcon(tab.kind)}
                <span className="max-w-[150px] truncate font-mono text-[11px]">
                  {tab.folder ? `${tab.folder}/` : ""}
                  {tab.name}
                </span>
                {tab.id === mainDocumentFileId && (
                  <span
                    title="Dokumen Utama (Main Document)"
                    className="text-amber-500 shrink-0"
                  >
                    <Star className="w-2.5 h-2.5 fill-current" />
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  title={`Tutup tab ${tab.name}`}
                  className="ml-0.5 rounded p-0.5 text-muted hover:bg-hover hover:text-main"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {file && !isBinaryAsset && (
            <span className="text-[11px] text-muted hidden sm:inline mr-1">
              Ln {cursorPos.line}, Col {cursorPos.col}
            </span>
          )}

          <div className="flex items-center gap-0.5 border-l border-subtle pl-1">
            <button
              type="button"
              disabled={!canMoveLeft}
              onClick={onMovePaneLeft}
              title="Geser panel Editor ke kiri"
              className="rounded p-1 text-muted hover:bg-hover hover:text-main disabled:opacity-25"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canMoveRight}
              onClick={onMovePaneRight}
              title="Geser panel Editor ke kanan"
              className="rounded p-1 text-muted hover:bg-hover hover:text-main disabled:opacity-25"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Konten Editor / Pratinjau Gambar & Aset PDF */}
      {!file ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <FileCode2 className="w-10 h-10 text-muted mb-3" />
          <p className="text-sm font-medium text-main">
            Tidak ada tab file yang terbuka
          </p>
          <p className="mt-1 text-xs text-secondary max-w-xs">
            Pilih file dari panel <strong>LaTeX</strong> atau buat file{" "}
            <code>.tex</code> baru.
          </p>
          <button
            type="button"
            onClick={onCreateNewTex}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover transition"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            Buat File .tex Baru
          </button>
        </div>
      ) : isBinaryAsset ? (
        <div className="flex flex-1 flex-col overflow-auto bg-app p-5 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-subtle bg-surface px-4 py-3">
            <div>
              <div className="text-xs font-bold text-main font-mono">
                {file.folder ? `${file.folder}/` : ""}
                {file.name}
              </div>
              <p className="text-[11px] text-secondary mt-0.5">
                Gunakan perintah <code>\usepackage&#123;graphicx&#125;</code> di
                dokumen <code>.tex</code> untuk menyisipkan berkas ini.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(latexFigureSnippet)
                  .catch(() => {});
                setSnippetCopied(true);
                setTimeout(() => setSnippetCopied(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover transition"
            >
              {snippetCopied ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {snippetCopied ? "Kode Disalin!" : "Salin Kode \\begin{figure}"}
            </button>
          </div>

          <div className="flex flex-1 items-center justify-center rounded-xl border border-subtle bg-surface p-4 min-h-[260px]">
            {file.kind === "image" && file.assetUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={file.assetUrl}
                alt={file.name}
                className="max-h-[65vh] max-w-full rounded object-contain shadow-xs"
              />
            ) : file.kind === "asset-pdf" && file.assetUrl ? (
              <iframe
                src={file.assetUrl}
                title={file.name}
                className="h-full min-h-[420px] w-full rounded border-0"
              />
            ) : (
              <p className="text-xs text-muted">Pratinjau tidak tersedia.</p>
            )}
          </div>
        </div>
      ) : (
        <div ref={editorContainerRef} className="relative flex-1 min-h-0">
          <Editor
            path={file.id}
            language={language}
            theme={monacoTheme}
            defaultValue={file.content ?? ""}
            onChange={handleEditorChange}
            onMount={handleEditorMount}
            options={{
              fontSize: 13.5,
              lineHeight: 22,
              fontFamily: "'JetBrains Mono', Menlo, Monaco, monospace",
              wordWrap: "on",
              minimap: { enabled: false },
              lineNumbersMinChars: 3,
              padding: { top: 16, bottom: 36 },
              scrollBeyondLastLine: false,
              smoothScrolling: true,
              automaticLayout: true,
            }}
          />

          {/* Compact Floating AI Check Pill */}
          {detectedCitation && file.kind === "tex" && (
            <div
              style={
                customPinnedPos
                  ? {
                      left: `${customPinnedPos.x}px`,
                      top: `${customPinnedPos.y}px`,
                    }
                  : { right: "18px", top: `${floatingTop}px` }
              }
              className="absolute z-20 inline-flex h-7 items-center gap-1 rounded-full border border-cite/45 bg-panel/95 pl-1.5 pr-1 shadow-md backdrop-blur-md transition-[top] duration-150"
            >
              <span
                onMouseDown={startDragPill}
                onDoubleClick={() => setCustomPinnedPos(null)}
                title="Geser posisi tombol (klik ganda untuk kembali mengikuti baris kursor)"
                className="cursor-grab active:cursor-grabbing p-0.5 text-muted hover:text-main"
              >
                <GripVertical className="w-3 h-3" />
              </span>

              {detectedCitation.citationKeys.length > 1 ? (
                <select
                  value={selectedKey}
                  onChange={(e) => setSelectedKey(e.target.value)}
                  className="max-w-[95px] rounded-full bg-surface border border-subtle px-1.5 py-0.2 text-[10px] font-mono text-cite focus:outline-none"
                >
                  {detectedCitation.citationKeys.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              ) : (
                <code className="max-w-[95px] truncate px-1 text-[10px] font-mono font-semibold text-cite">
                  {detectedCitation.activeKey}
                </code>
              )}

              <button
                type="button"
                disabled={isVerifying}
                title={`Lacak kalimat ini di PDF referensi (${
                  selectedKey || detectedCitation.activeKey
                })`}
                onClick={() =>
                  onVerifyCitation(
                    detectedCitation,
                    selectedKey || detectedCitation.activeKey
                  )
                }
                className="inline-flex h-5 items-center gap-1 rounded-full bg-accent px-2.5 text-[10px] font-semibold text-white shadow-xs hover:bg-accent-hover disabled:opacity-60 transition"
              >
                {isVerifying ? (
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                ) : (
                  <Sparkles className="w-2.5 h-2.5" />
                )}
                <span>{isVerifying ? "Cek..." : "AI Cek"}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

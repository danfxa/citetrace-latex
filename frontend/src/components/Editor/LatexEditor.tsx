"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import {
  Bold,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  FileCode2,
  FilePlus2,
  FileText,
  GripVertical,
  Image as ImageIcon,
  Italic,
  List,
  Loader2,
  MoreHorizontal,
  Omega,
  Plus,
  Quote,
  Redo2,
  Search,
  Sparkles,
  Star,
  Table2,
  Type,
  Undo2,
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

export type EditorCommandType =
  | "undo"
  | "redo"
  | "find"
  | "bold"
  | "italic"
  | "math"
  | "section"
  | "subsection"
  | "subsubsection"
  | "itemize"
  | "cite"
  | "figure"
  | "table"
  | "equation"
  | "insert_text";

export interface EditorCommandRequest {
  type: EditorCommandType;
  text?: string;
  timestamp: number;
}

interface LatexEditorProps {
  file: ProjectFile | null;
  openTabs: ProjectFile[];
  bibEntries: BibEntrySummary[];
  theme: ThemeMode;
  editorPaperMode?: "light" | "dark";
  targetNavigation?: EditorJumpLocation | null;
  onClearTargetNavigation?: () => void;
  editorCommand?: EditorCommandRequest | null;
  onCursorLineChange?: (lineNumber: number) => void;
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

function renderInlineLatexVisual(
  line: string,
  onClickCite: (key: string) => void
): React.ReactNode {
  const parts = line.split(
    /(\\textbf\{[^}]*\}|\\textit\{[^}]*\}|\\emph\{[^}]*\}|\\cite[a-z]*\*?(?:\[[^\]]*\])?\{[^}]*\}|\$[^$]+\$)/g
  );
  return parts.map((part, idx) => {
    if (!part) return null;
    const boldM = /^\\textbf\{([^}]*)\}$/.exec(part);
    if (boldM) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {boldM[1]}
        </strong>
      );
    }
    const italicM = /^\\(?:textit|emph)\{([^}]*)\}$/.exec(part);
    if (italicM) {
      return (
        <em key={idx} className="italic text-slate-800">
          {italicM[1]}
        </em>
      );
    }
    const citeM = /^\\cite[a-z]*\*?(?:\[[^\]]*\])?\{([^}]*)\}$/.exec(part);
    if (citeM) {
      const keys = citeM[1]
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      return (
        <span key={idx} className="inline-flex items-center gap-1 mx-0.5">
          {keys.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => onClickCite(k)}
              title={`Klik untuk melacak sitasi ${k} di PDF sumber`}
              className="inline-flex items-center gap-0.5 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.2 font-mono text-[11px] font-semibold text-amber-800 hover:bg-amber-200 transition"
            >
              [{k}]
            </button>
          ))}
        </span>
      );
    }
    if (part.startsWith("$") && part.endsWith("$")) {
      return (
        <code
          key={idx}
          className="rounded bg-teal-50 px-1 py-0.5 font-mono text-[12px] text-teal-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export default function LatexEditor({
  file,
  openTabs,
  bibEntries,
  theme,
  editorPaperMode = "light",
  targetNavigation,
  onClearTargetNavigation,
  editorCommand,
  onCursorLineChange,
  mainDocumentFileId,
  isVerifying,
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

  const handledNavRef = useRef<number | null>(null);
  const handledCmdRef = useRef<number | null>(null);
  const isInternalEditRef = useRef<boolean>(false);
  const lastEmittedValueRef = useRef<Record<string, string>>({});

  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [detectedCitation, setDetectedCitation] =
    useState<DetectedCitation | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [snippetCopied, setSnippetCopied] = useState(false);
  const [viewMode, setViewMode] = useState<"code" | "visual">("code");
  const [isHeadingMenuOpen, setIsHeadingMenuOpen] = useState(false);
  const [isMoreInsertOpen, setIsMoreInsertOpen] = useState(false);

  const [floatingTop, setFloatingTop] = useState<number>(14);
  const [customPinnedPos, setCustomPinnedPos] = useState<{
    x: number;
    y: number;
  } | null>(null);

  const monacoTheme =
    editorPaperMode === "dark"
      ? "citetrace-soft-dark"
      : theme === "warm-light"
      ? "citetrace-warm"
      : "citetrace-overleaf-light";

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

  // Run formatting / insertion command directly inside Monaco
  const runEditorCommand = useCallback(
    (type: EditorCommandType, payloadText?: string) => {
      if (viewMode === "visual") {
        setViewMode("code");
      }
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();

      if (type === "undo") {
        editor.trigger("toolbar", "undo", null);
        return;
      }
      if (type === "redo") {
        editor.trigger("toolbar", "redo", null);
        return;
      }
      if (type === "find") {
        editor.trigger("toolbar", "actions.find", null);
        return;
      }

      const model = editor.getModel();
      const selection = editor.getSelection();
      if (!model || !selection) return;

      if (type === "insert_text" && payloadText) {
        const lineContent = model.getLineContent(selection.startLineNumber);
        const charBefore =
          selection.startColumn > 1
            ? lineContent[selection.startColumn - 2]
            : "";
        const needsLeadingSpace = Boolean(charBefore && !/\s/.test(charBefore));
        const textToInsert = needsLeadingSpace
          ? ` ${payloadText}`
          : payloadText;

        editor.pushUndoStop();
        editor.executeEdits("pdf-paraphrase", [
          {
            range: selection,
            text: textToInsert,
            forceMoveMarkers: true,
          },
        ]);
        editor.pushUndoStop();

        const newPos = editor.getPosition();
        if (newPos) {
          editor.revealLineInCenter(newPos.lineNumber);
          const monacoInstance = monacoRef.current;
          if (monacoInstance) {
            const dec = editor.deltaDecorations(
              [],
              [
                {
                  range: new monacoInstance.Range(
                    selection.startLineNumber,
                    1,
                    newPos.lineNumber,
                    1
                  ),
                  options: {
                    isWholeLine: true,
                    className: "bg-emerald-500/15 border-l-4 border-emerald-500",
                  },
                },
              ]
            );
            setTimeout(() => {
              editorRef.current?.deltaDecorations(dec, []);
            }, 2200);
          }
        }
        editor.focus();
        return;
      }

      const selectedText = model.getValueInRange(selection);

      const wrapOrInsert = (prefix: string, suffix: string, placeholder: string) => {
        const inner = selectedText || placeholder;
        const text = `${prefix}${inner}${suffix}`;
        editor.executeEdits("toolbar", [
          {
            range: selection,
            text,
            forceMoveMarkers: true,
          },
        ]);
        editor.focus();
      };

      switch (type) {
        case "bold":
          wrapOrInsert("\\textbf{", "}", "teks tebal");
          break;
        case "italic":
          wrapOrInsert("\\textit{", "}", "teks miring");
          break;
        case "math":
          wrapOrInsert("$", "$", "x^2 + y^2 = z^2");
          break;
        case "section":
          wrapOrInsert("\n\\section{", "}\n", "Judul Bagian");
          break;
        case "subsection":
          wrapOrInsert("\n\\subsection{", "}\n", "Sub Bagian");
          break;
        case "subsubsection":
          wrapOrInsert("\n\\subsubsection{", "}\n", "Sub-sub Bagian");
          break;
        case "itemize":
          wrapOrInsert(
            "\n\\begin{itemize}\n  \\item ",
            "\n  \\item Butir kedua\n\\end{itemize}\n",
            "Butir pertama"
          );
          break;
        case "cite": {
          const firstKey = bibEntriesRef.current[0]?.key || "key";
          wrapOrInsert("\\cite{", "}", firstKey);
          break;
        }
        case "figure":
          wrapOrInsert(
            "\n\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{",
            "}\n  \\caption{Judul gambar}\n  \\label{fig:gambar}\n\\end{figure}\n",
            "gambar.png"
          );
          break;
        case "table":
          wrapOrInsert(
            "\n\\begin{table}[htbp]\n  \\centering\n  \\caption{",
            "}\n  \\begin{tabular}{lcc}\n    \\hline\n    Kolom 1 & Kolom 2 & Kolom 3 \\\\\n    \\hline\n    Data A & 1.0 & 2.0 \\\\\n    \\hline\n  \\end{tabular}\n  \\label{tab:tabel}\n\\end{table}\n",
            "Judul Tabel"
          );
          break;
        case "equation":
          wrapOrInsert(
            "\n\\begin{equation}\n  ",
            "\n  \\label{eq:persamaan}\n\\end{equation}\n",
            "E = mc^2"
          );
          break;
      }
    },
    [viewMode]
  );

  // Execute external commands sent from top header menu bar, icon rail, or PDF paraphrase
  useEffect(() => {
    if (!editorCommand) return;
    if (handledCmdRef.current === editorCommand.timestamp) return;
    handledCmdRef.current = editorCommand.timestamp;
    runEditorCommand(editorCommand.type, editorCommand.text);
  }, [editorCommand, runEditorCommand]);

  // 1. One-shot navigation jump (outline or citation tracker)
  useEffect(() => {
    if (!targetNavigation || !editorRef.current) return;
    if (handledNavRef.current === targetNavigation.timestamp) return;

    if (file?.id === targetNavigation.fileId) {
      handledNavRef.current = targetNavigation.timestamp;
      if (viewMode === "visual") setViewMode("code");
      const editor = editorRef.current;
      const monacoInstance = monacoRef.current;

      editor.revealLineInCenter(targetNavigation.lineNumber);
      editor.setPosition({
        lineNumber: targetNavigation.lineNumber,
        column: 1,
      });
      editor.focus();
      onCursorLineChange?.(targetNavigation.lineNumber);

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
  }, [targetNavigation, file?.id, onClearTargetNavigation, onCursorLineChange, viewMode]);

  // 2. Sync external content changes without disturbing cursor
  useEffect(() => {
    if (!file || !editorRef.current) return;
    const editor = editorRef.current;
    const model = editor.getModel();
    if (!model) return;

    if (isInternalEditRef.current) {
      isInternalEditRef.current = false;
      return;
    }

    const incoming = file.content ?? "";
    const lastEmitted = lastEmittedValueRef.current[file.id];
    if (incoming === lastEmitted) return;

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

  // 3. Reset citation detection on file switch
  useEffect(() => {
    activeFileRef.current = file;
    setSnippetCopied(false);
    if (!file || file.kind !== "tex") {
      setDetectedCitation(null);
      setViewMode("code");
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
    onCursorLineChange?.(pos.lineNumber);

    if (!currentFile || currentFile.kind !== "tex") {
      setDetectedCitation(null);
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
      return <ImageIcon className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
    }
    if (kind === "asset-pdf") {
      return <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
    }
    if (kind === "bib") {
      return <BookOpen className="w-3.5 h-3.5 text-cite shrink-0" />;
    }
    return <FileCode2 className="w-3.5 h-3.5 text-[#27b863] shrink-0" />;
  };

  const isBinaryAsset =
    file?.kind === "image" || file?.kind === "asset-pdf";
  const lowerName = (file?.name ?? "").toLowerCase();
  const language =
    file?.kind === "bib"
      ? "bibtex"
      : lowerName.endsWith(".py")
      ? "python"
      : lowerName.endsWith(".json") || lowerName.endsWith(".ipynb")
      ? "json"
      : lowerName.endsWith(".js") || lowerName.endsWith(".jsx")
      ? "javascript"
      : lowerName.endsWith(".ts") || lowerName.endsWith(".tsx")
      ? "typescript"
      : lowerName.endsWith(".sql")
      ? "sql"
      : lowerName.endsWith(".sh")
      ? "shell"
      : lowerName.endsWith(".yaml") || lowerName.endsWith(".yml")
      ? "yaml"
      : lowerName.endsWith(".md")
      ? "markdown"
      : lowerName.endsWith(".csv") || lowerName.endsWith(".txt")
      ? "plaintext"
      : "latex";

  const latexFigureSnippet = file
    ? `\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{${
        file.folder ? `${file.folder}/${file.name}` : file.name
      }}\n  \\caption{Judul gambar}\n  \\label{fig:${file.name.replace(
        /\.[^.]+$/,
        ""
      )}}\n\\end{figure}`
    : "";

  // Visual Preview Parser for Overleaf-style "Visual" mode
  const visualBlocks = useMemo(() => {
    if (viewMode !== "visual" || !file?.content) return [];
    const raw = file.content;
    const bodyMatch = /\\begin\{document\}([\s\S]*?)\\end\{document\}/.exec(
      raw
    );
    const body = bodyMatch ? bodyMatch[1] : raw;
    const titleMatch = /\\title\{([^}]+)\}/.exec(raw);
    const authorMatch = /\\author\{([^}]+)\}/.exec(raw);

    const blocks: Array<{
      type: "title" | "author" | "h1" | "h2" | "h3" | "p" | "item";
      text: string;
      lineNumber: number;
    }> = [];

    if (titleMatch) {
      blocks.push({ type: "title", text: titleMatch[1], lineNumber: 1 });
    }
    if (authorMatch) {
      blocks.push({ type: "author", text: authorMatch[1], lineNumber: 1 });
    }

    const lines = body.split(/\r?\n/);
    let paragraphBuf: string[] = [];
    let paragraphStart = 1;

    const flushPara = () => {
      const joined = paragraphBuf.join(" ").trim();
      if (joined) {
        blocks.push({ type: "p", text: joined, lineNumber: paragraphStart });
      }
      paragraphBuf = [];
    };

    lines.forEach((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line || line.startsWith("%")) {
        flushPara();
        return;
      }
      if (
        /^\\(maketitle|newpage|clearpage|tableofcontents|bibliographystyle|bibliography|begin\{|end\{|centering|label\{|addcontentsline)/.test(
          line
        )
      ) {
        flushPara();
        return;
      }
      const sec = /^\\section\*?(?:\[[^\]]*\])?\{(.+)\}/.exec(line);
      if (sec) {
        flushPara();
        blocks.push({ type: "h1", text: sec[1], lineNumber: idx + 1 });
        return;
      }
      const subsec = /^\\subsection\*?(?:\[[^\]]*\])?\{(.+)\}/.exec(line);
      if (subsec) {
        flushPara();
        blocks.push({ type: "h2", text: subsec[1], lineNumber: idx + 1 });
        return;
      }
      const subsub = /^\\subsubsection\*?(?:\[[^\]]*\])?\{(.+)\}/.exec(line);
      if (subsub) {
        flushPara();
        blocks.push({ type: "h3", text: subsub[1], lineNumber: idx + 1 });
        return;
      }
      const itemM = /^\\item\s+(.+)/.exec(line);
      if (itemM) {
        flushPara();
        blocks.push({ type: "item", text: itemM[1], lineNumber: idx + 1 });
        return;
      }
      if (paragraphBuf.length === 0) paragraphStart = idx + 1;
      paragraphBuf.push(line);
    });
    flushPara();
    return blocks;
  }, [viewMode, file?.content]);

  return (
    <section className="relative flex h-full w-full flex-col bg-panel text-main">
      {/* Row 1: Overleaf-Style File Tabs Strip */}
      <div className="flex h-9 shrink-0 items-end justify-between border-b border-subtle bg-app px-1.5 gap-1">
        <div className="flex items-end gap-0.5 overflow-x-auto no-scrollbar min-w-0 flex-1 pt-1">
          {openTabs.map((tab) => {
            const isTabActive = file?.id === tab.id;
            return (
              <div
                key={tab.id}
                onClick={() => onSelectTab(tab.id)}
                className={`group flex h-8 items-center gap-1.5 rounded-t-md px-3 text-xs cursor-pointer shrink-0 border-x border-t transition ${
                  isTabActive
                    ? "bg-panel border-subtle text-main font-semibold border-t-2 border-t-[#27b863]"
                    : "bg-app/60 border-transparent text-secondary hover:bg-hover/60 hover:text-main"
                }`}
              >
                {renderTabIcon(tab.kind)}
                <span className="max-w-[180px] truncate text-[12px]">
                  {tab.folder ? `${tab.folder}/` : ""}
                  {tab.name}
                </span>
                {tab.id === mainDocumentFileId && (
                  <span
                    title="Dokumen Utama (Main Document)"
                    className="text-amber-400 shrink-0"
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

          <button
            type="button"
            onClick={onCreateNewTex}
            title="Buat file .tex baru"
            className="mb-1 ml-1 rounded p-1 text-muted hover:bg-hover hover:text-main transition shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {file && !isBinaryAsset && (
          <span className="pb-1.5 pr-1 text-[10.5px] text-muted hidden xl:inline shrink-0 font-mono">
            Ln {cursorPos.line}, Col {cursorPos.col}
          </span>
        )}
      </div>

      {/* Row 2: Overleaf Rich Formatting & Code/Visual Mode Toolbar */}
      {file && !isBinaryAsset && (
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-subtle bg-panel px-2.5">
          {/* Left formatting controls */}
          <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => {
                if (detectedCitation) {
                  onVerifyCitation(
                    detectedCitation,
                    selectedKey || detectedCitation.activeKey
                  );
                } else {
                  runEditorCommand("cite");
                }
              }}
              title={
                detectedCitation
                  ? `AI Cek Sitasi (${detectedCitation.activeKey})`
                  : "Sisipkan sitasi \\cite{}"
              }
              className={`rounded p-1.5 transition ${
                detectedCitation
                  ? "text-[#27b863] bg-[#239b56]/15 hover:bg-[#239b56]/25"
                  : "text-secondary hover:bg-hover hover:text-main"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>

            <div className="mx-1 h-4 w-px bg-subtle" />

            <button
              type="button"
              onClick={() => runEditorCommand("undo")}
              title="Undo (Ctrl+Z)"
              className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => runEditorCommand("redo")}
              title="Redo (Ctrl+Y)"
              className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <div className="mx-1 h-4 w-px bg-subtle" />

            {/* Heading TT Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setIsHeadingMenuOpen((p) => !p);
                  setIsMoreInsertOpen(false);
                }}
                title="Sisipkan Heading (Section / Subsection)"
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-secondary hover:bg-hover hover:text-main transition"
              >
                <Type className="w-3.5 h-3.5" />
                <ChevronDown className="w-3 h-3" />
              </button>
              {isHeadingMenuOpen && (
                <div className="absolute left-0 top-full mt-1 w-40 rounded-lg border border-subtle bg-panel p-1 shadow-xl z-40">
                  {(
                    [
                      ["section", "\\section{}"],
                      ["subsection", "\\subsection{}"],
                      ["subsubsection", "\\subsubsection{}"],
                    ] as const
                  ).map(([cmd, label]) => (
                    <button
                      key={cmd}
                      type="button"
                      onClick={() => {
                        setIsHeadingMenuOpen(false);
                        runEditorCommand(cmd);
                      }}
                      className="w-full rounded px-2.5 py-1.5 text-left font-mono text-[11px] text-main hover:bg-hover transition"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => runEditorCommand("bold")}
              title="Tebal (\\textbf{})"
              className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => runEditorCommand("italic")}
              title="Miring (\\textit{})"
              className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => runEditorCommand("itemize")}
              title="Daftar Butir (\\begin{itemize})"
              className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => runEditorCommand("math")}
              title="Rumus Matematika ($...$)"
              className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
            >
              <Omega className="w-3.5 h-3.5" />
            </button>

            {/* More Insert (...) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setIsMoreInsertOpen((p) => !p);
                  setIsHeadingMenuOpen(false);
                }}
                title="Sisipkan Sitasi, Gambar, Tabel, atau Persamaan"
                className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>
              {isMoreInsertOpen && (
                <div className="absolute left-0 top-full mt-1 w-44 rounded-lg border border-subtle bg-panel p-1 shadow-xl z-40">
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreInsertOpen(false);
                      runEditorCommand("cite");
                    }}
                    className="w-full flex items-center gap-2 rounded px-2.5 py-1.5 text-xs text-main hover:bg-hover"
                  >
                    <Quote className="w-3.5 h-3.5 text-cite" />
                    <span>Sisipkan Sitasi</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreInsertOpen(false);
                      runEditorCommand("figure");
                    }}
                    className="w-full flex items-center gap-2 rounded px-2.5 py-1.5 text-xs text-main hover:bg-hover"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Sisipkan Figure</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreInsertOpen(false);
                      runEditorCommand("table");
                    }}
                    className="w-full flex items-center gap-2 rounded px-2.5 py-1.5 text-xs text-main hover:bg-hover"
                  >
                    <Table2 className="w-3.5 h-3.5 text-sky-400" />
                    <span>Sisipkan Tabel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreInsertOpen(false);
                      runEditorCommand("equation");
                    }}
                    className="w-full flex items-center gap-2 rounded px-2.5 py-1.5 text-xs text-main hover:bg-hover"
                  >
                    <Omega className="w-3.5 h-3.5 text-purple-400" />
                    <span>Blok Equation</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right side: [Code | Visual] pill + Search icon */}
          <div className="flex items-center gap-1.5 shrink-0">
            {file.kind === "tex" && (
              <div className="inline-flex items-center rounded-md border border-subtle bg-app p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setViewMode("code")}
                  className={`rounded px-2.5 py-0.5 transition ${
                    viewMode === "code"
                      ? "bg-[#1e7a44] text-white shadow-2xs"
                      : "text-secondary hover:text-main"
                  }`}
                >
                  Code
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("visual")}
                  className={`rounded px-2.5 py-0.5 transition ${
                    viewMode === "visual"
                      ? "bg-[#1e7a44] text-white shadow-2xs"
                      : "text-secondary hover:text-main"
                  }`}
                >
                  Visual
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => runEditorCommand("find")}
              title="Cari di dalam file (Ctrl+F)"
              className="rounded p-1.5 text-secondary hover:bg-hover hover:text-main transition"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Konten Editor / Visual Mode / Pratinjau Gambar & Aset PDF */}
      {!file ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center bg-surface">
          <FileCode2 className="w-10 h-10 text-muted mb-3" />
          <p className="text-sm font-medium text-main">
            Tidak ada tab file yang terbuka
          </p>
          <p className="mt-1 text-xs text-secondary max-w-xs">
            Pilih file dari panel <strong>File tree</strong> atau buat file{" "}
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
      ) : viewMode === "visual" && file.kind === "tex" ? (
        <div className="flex-1 overflow-y-auto bg-white text-slate-800 px-8 py-7">
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
              <span>
                Mode pratinjau <strong>Visual</strong> — klik sitasi{" "}
                <code>[key]</code> untuk cek AI, atau beralih ke{" "}
                <strong>Code</strong> untuk mengedit sumber LaTeX.
              </span>
              <button
                type="button"
                onClick={() => setViewMode("code")}
                className="shrink-0 rounded bg-[#1f8a4c] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#19733f]"
              >
                Edit Code
              </button>
            </div>

            {visualBlocks.length === 0 ? (
              <p className="text-sm text-slate-400 italic py-10 text-center">
                Belum ada konten dokumen untuk ditampilkan dalam mode Visual.
              </p>
            ) : (
              visualBlocks.map((b, i) => {
                const handleVisualCiteClick = (key: string) => {
                  onVerifyCitation(
                    {
                      sentence: b.text,
                      citationKeys: [key],
                      activeKey: key,
                      startOffset: 0,
                      endOffset: b.text.length,
                      lineNumber: b.lineNumber,
                    },
                    key
                  );
                };

                if (b.type === "title") {
                  return (
                    <h1
                      key={i}
                      className="text-2xl font-bold text-slate-900 text-center pt-2"
                    >
                      {b.text}
                    </h1>
                  );
                }
                if (b.type === "author") {
                  return (
                    <p
                      key={i}
                      className="text-sm text-slate-600 text-center pb-3 border-b border-slate-200"
                    >
                      {b.text}
                    </p>
                  );
                }
                if (b.type === "h1") {
                  return (
                    <h2
                      key={i}
                      className="text-lg font-bold text-slate-900 pt-3"
                    >
                      {renderInlineLatexVisual(b.text, handleVisualCiteClick)}
                    </h2>
                  );
                }
                if (b.type === "h2") {
                  return (
                    <h3
                      key={i}
                      className="text-base font-semibold text-slate-800 pt-2"
                    >
                      {renderInlineLatexVisual(b.text, handleVisualCiteClick)}
                    </h3>
                  );
                }
                if (b.type === "h3") {
                  return (
                    <h4
                      key={i}
                      className="text-sm font-semibold text-slate-700 pt-1"
                    >
                      {renderInlineLatexVisual(b.text, handleVisualCiteClick)}
                    </h4>
                  );
                }
                if (b.type === "item") {
                  return (
                    <div
                      key={i}
                      className="flex items-start gap-2 pl-4 text-sm leading-relaxed text-slate-700"
                    >
                      <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-slate-500 shrink-0" />
                      <span>
                        {renderInlineLatexVisual(b.text, handleVisualCiteClick)}
                      </span>
                    </div>
                  );
                }
                return (
                  <p key={i} className="text-sm leading-relaxed text-slate-700">
                    {renderInlineLatexVisual(b.text, handleVisualCiteClick)}
                  </p>
                );
              })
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
              padding: { top: 14, bottom: 36 },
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

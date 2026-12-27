"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  BookOpen,
  Code2,
  FileCode2,
  Heading1,
  Heading2,
  Image as ImageIcon,
  Italic,
  List,
  ListOrdered,
  Omega,
  Pilcrow,
  Plus,
  Quote,
  Sparkles,
  Table2,
  Trash2,
} from "lucide-react";
import { DetectedCitation, ProjectFile, ThemeMode } from "@/types/project";
import { BibEntrySummary } from "@/lib/citationParser";

// ============================================================================
// Structured LaTeX <-> Visual Document Parser & Lossless Round-Trip Serializer
// ============================================================================

type VisualBlock =
  | {
      id: string;
      type: "heading";
      level: 1 | 2 | 3;
      starred: boolean;
      text: string;
      lineNumber: number;
    }
  | {
      id: string;
      type: "abstract";
      text: string;
      lineNumber: number;
    }
  | {
      id: string;
      type: "paragraph";
      text: string;
      lineNumber: number;
    }
  | {
      id: string;
      type: "figure";
      imagePath: string;
      width: string;
      caption: string;
      label: string;
      placement: string;
      lineNumber: number;
    }
  | {
      id: string;
      type: "list";
      ordered: boolean;
      items: string[];
      lineNumber: number;
    }
  | {
      id: string;
      type: "equation";
      formula: string;
      label: string;
      numbered: boolean;
      lineNumber: number;
    }
  | {
      id: string;
      type: "table";
      caption: string;
      label: string;
      rawLatex: string;
      lineNumber: number;
    }
  | {
      id: string;
      type: "raw";
      summary: string;
      rawLatex: string;
      lineNumber: number;
    };

interface ParsedLatexDocument {
  hasDocumentEnv: boolean;
  preamble: string;
  postamble: string;
  title: string;
  author: string;
  date: string;
  hasTitleMacro: boolean;
  hasMaketitle: boolean;
  blocks: VisualBlock[];
}

function extractBalancedCommandArg(src: string, cmdName: string): string {
  const re = new RegExp(`\\\\${cmdName}\\s*\\{`, "m");
  const m = re.exec(src);
  if (!m) return "";
  let i = m.index + m[0].length;
  let depth = 1;
  while (i < src.length && depth > 0) {
    if (src[i] === "{" && src[i - 1] !== "\\") depth++;
    else if (src[i] === "}" && src[i - 1] !== "\\") depth--;
    if (depth > 0) i++;
  }
  return src.slice(m.index + m[0].length, i).trim();
}

function replaceBalancedCommandArg(
  src: string,
  cmdName: string,
  newValue: string
): string {
  const re = new RegExp(`\\\\${cmdName}\\s*\\{`, "m");
  const m = re.exec(src);
  if (!m) return src;
  let i = m.index + m[0].length;
  let depth = 1;
  while (i < src.length && depth > 0) {
    if (src[i] === "{" && src[i - 1] !== "\\") depth++;
    else if (src[i] === "}" && src[i - 1] !== "\\") depth--;
    if (depth > 0) i++;
  }
  return src.slice(0, m.index + m[0].length) + newValue + src.slice(i);
}

function summarizeRawBlock(raw: string): string {
  const trimmed = raw.trim();
  if (/^\\(?:newpage|clearpage|pagebreak)\b/.test(trimmed)) {
    return "Pemisah Halaman (Page Break)";
  }
  if (/^\\tableofcontents\b/.test(trimmed)) {
    return "Daftar Isi Otomatis (\\tableofcontents)";
  }
  if (/^\\(?:bibliography|printbibliography|bibliographystyle)\b/.test(trimmed)) {
    const m = /\\bibliography\{([^}]+)\}/.exec(trimmed);
    return m ? `Daftar Pustaka (${m[1]}.bib)` : "Daftar Pustaka Otomatis";
  }
  if (/\\lstinputlisting/.test(trimmed)) {
    const m = /\\lstinputlisting(?:\[[^\]]*\])?\{([^}]+)\}/.exec(trimmed);
    return m ? `Lampiran Kode: ${m[1]}` : "Lampiran Kode Sumber";
  }
  if (/^\\addcontentsline/.test(trimmed)) {
    return "Penanda Daftar Isi (\\addcontentsline)";
  }
  if (/^\\(?:input|include)\{/.test(trimmed)) {
    const m = /\\(?:input|include)\{([^}]+)\}/.exec(trimmed);
    return m ? `Sisipan Sub-dokumen: ${m[1]}` : "Sisipan Sub-dokumen";
  }
  return trimmed.slice(0, 65) + (trimmed.length > 65 ? "..." : "");
}

function parseLatexDocument(source: string): ParsedLatexDocument {
  const beginMatch = /\\begin\{document\}/.exec(source);
  const endMatch = /\\end\{document\}/.exec(source);

  const hasDocumentEnv = Boolean(
    beginMatch && endMatch && endMatch.index > beginMatch.index
  );

  const preamble = hasDocumentEnv
    ? source.slice(0, beginMatch!.index + beginMatch![0].length)
    : "";
  const bodyRaw = hasDocumentEnv
    ? source.slice(beginMatch!.index + beginMatch![0].length, endMatch!.index)
    : source;
  const postamble = hasDocumentEnv ? source.slice(endMatch!.index) : "";

  const headerSearchScope = hasDocumentEnv ? preamble : source;
  const title = extractBalancedCommandArg(headerSearchScope, "title");
  const author = extractBalancedCommandArg(headerSearchScope, "author");
  const date = extractBalancedCommandArg(headerSearchScope, "date");
  const hasTitleMacro = /\\title\s*\{/.test(headerSearchScope);
  const hasMaketitle = /\\maketitle\b/.test(bodyRaw);

  const bodyStartLine = hasDocumentEnv
    ? source.slice(0, beginMatch!.index).split("\n").length
    : 1;

  const lines = bodyRaw.split(/\r?\n/);
  const blocks: VisualBlock[] = [];
  let paraLines: string[] = [];
  let paraStartLine = bodyStartLine;
  let blockCounter = 0;
  const nextId = (prefix: string) => `${prefix}-${blockCounter++}`;

  const flushParagraph = () => {
    const joined = paraLines.join("\n").trim();
    if (joined) {
      blocks.push({
        id: nextId("p"),
        type: "paragraph",
        text: joined,
        lineNumber: paraStartLine,
      });
    }
    paraLines = [];
  };

  let i = 0;
  while (i < lines.length) {
    const lineNum = bodyStartLine + i;
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushParagraph();
      i++;
      continue;
    }

    // Comment lines: group or preserve silently in raw only if non-decorative
    if (trimmed.startsWith("%")) {
      flushParagraph();
      const commentLines = [rawLine];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith("%")) {
        i++;
        commentLines.push(lines[i]);
      }
      blocks.push({
        id: nextId("raw"),
        type: "raw",
        summary: "",
        rawLatex: commentLines.join("\n"),
        lineNumber: lineNum,
      });
      i++;
      continue;
    }

    if (/^\\maketitle\b/.test(trimmed)) {
      flushParagraph();
      i++;
      continue;
    }

    // Section / Subsection / Subsubsection
    const headMatch =
      /^\\(section|subsection|subsubsection)(\*?)(?:\[[^\]]*\])?\{([\s\S]+)\}\s*$/.exec(
        trimmed
      );
    if (headMatch) {
      flushParagraph();
      const level =
        headMatch[1] === "section"
          ? 1
          : headMatch[1] === "subsection"
          ? 2
          : 3;
      blocks.push({
        id: nextId("h"),
        type: "heading",
        level,
        starred: headMatch[2] === "*",
        text: headMatch[3].trim(),
        lineNumber: lineNum,
      });
      i++;
      continue;
    }

    // Environment blocks: abstract, figure, table, itemize, enumerate, equation, align
    const envMatch = /^\\begin\{(abstract|figure\*?|table\*?|itemize|enumerate|equation\*?|align\*?)\}/.exec(
      trimmed
    );
    if (envMatch) {
      flushParagraph();
      const envName = envMatch[1];
      const endTag = `\\end{${envName}}`;
      const envLines = [rawLine];
      while (i + 1 < lines.length && !lines[i].includes(endTag)) {
        i++;
        envLines.push(lines[i]);
      }
      const fullEnv = envLines.join("\n");
      const inner = fullEnv
        .replace(
          new RegExp(`^\\s*\\\\begin\\{${envName.replace("*", "\\*")}\\}(?:\\[[^\\]]*\\])?`),
          ""
        )
        .replace(
          new RegExp(`\\\\end\\{${envName.replace("*", "\\*")}\\}\\s*$`),
          ""
        )
        .trim();

      if (envName === "abstract") {
        blocks.push({
          id: nextId("abs"),
          type: "abstract",
          text: inner,
          lineNumber: lineNum,
        });
      } else if (envName.startsWith("figure")) {
        const placementM = /\\begin\{figure\*?\}\[([^\]]*)\]/.exec(fullEnv);
        const imgM =
          /\\includegraphics(?:\[([^\]]*)\])?\{([^}]+)\}/.exec(fullEnv);
        const widthM = imgM?.[1] ? /width\s*=\s*([^,\]]+)/.exec(imgM[1]) : null;
        const caption = extractBalancedCommandArg(fullEnv, "caption");
        const label = extractBalancedCommandArg(fullEnv, "label");
        blocks.push({
          id: nextId("fig"),
          type: "figure",
          imagePath: imgM?.[2]?.trim() || "gambar.png",
          width: widthM?.[1]?.trim() || "0.8\\textwidth",
          caption,
          label,
          placement: placementM?.[1]?.trim() || "htbp",
          lineNumber: lineNum,
        });
      } else if (envName.startsWith("table")) {
        const caption = extractBalancedCommandArg(fullEnv, "caption");
        const label = extractBalancedCommandArg(fullEnv, "label");
        blocks.push({
          id: nextId("tab"),
          type: "table",
          caption,
          label,
          rawLatex: fullEnv,
          lineNumber: lineNum,
        });
      } else if (envName === "itemize" || envName === "enumerate") {
        const items = inner
          .split(/\\item(?:\[[^\]]*\])?\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
        blocks.push({
          id: nextId("list"),
          type: "list",
          ordered: envName === "enumerate",
          items: items.length > 0 ? items : ["Butir pertama"],
          lineNumber: lineNum,
        });
      } else if (envName.startsWith("equation") || envName.startsWith("align")) {
        const label = extractBalancedCommandArg(inner, "label");
        const formula = inner
          .replace(/\\label\{[^}]*\}/g, "")
          .trim();
        blocks.push({
          id: nextId("eq"),
          type: "equation",
          formula,
          label,
          numbered: !envName.endsWith("*"),
          lineNumber: lineNum,
        });
      }
      i++;
      continue;
    }

    // Display math \[ ... \]
    if (trimmed.startsWith("\\[")) {
      flushParagraph();
      const mathLines = [rawLine];
      while (i + 1 < lines.length && !lines[i].includes("\\]")) {
        i++;
        mathLines.push(lines[i]);
      }
      const formula = mathLines
        .join("\n")
        .replace(/^\s*\\\[/, "")
        .replace(/\\\]\s*$/, "")
        .trim();
      blocks.push({
        id: nextId("eq"),
        type: "equation",
        formula,
        label: "",
        numbered: false,
        lineNumber: lineNum,
      });
      i++;
      continue;
    }

    // Standalone structural commands (newpage, bibliography, lstinputlisting, addcontentsline, etc.)
    if (
      /^\\(?:newpage|clearpage|pagebreak|tableofcontents|listoffigures|listoftables|bibliographystyle|bibliography|printbibliography|addcontentsline|lstinputlisting|input|include|vspace|hspace|noindent|appendix)\b/.test(
        trimmed
      )
    ) {
      flushParagraph();
      blocks.push({
        id: nextId("raw"),
        type: "raw",
        summary: summarizeRawBlock(trimmed),
        rawLatex: rawLine,
        lineNumber: lineNum,
      });
      i++;
      continue;
    }

    if (paraLines.length === 0) paraStartLine = lineNum;
    paraLines.push(rawLine);
    i++;
  }
  flushParagraph();

  return {
    hasDocumentEnv,
    preamble,
    postamble,
    title,
    author,
    date,
    hasTitleMacro,
    hasMaketitle,
    blocks,
  };
}

function serializeLatexDocument(doc: ParsedLatexDocument): string {
  let updatedPreamble = doc.preamble;
  if (doc.hasDocumentEnv && doc.hasTitleMacro) {
    updatedPreamble = replaceBalancedCommandArg(
      updatedPreamble,
      "title",
      doc.title
    );
    if (/\\author\s*\{/.test(updatedPreamble)) {
      updatedPreamble = replaceBalancedCommandArg(
        updatedPreamble,
        "author",
        doc.author
      );
    }
    if (/\\date\s*\{/.test(updatedPreamble)) {
      updatedPreamble = replaceBalancedCommandArg(
        updatedPreamble,
        "date",
        doc.date
      );
    }
  }

  const serializedBlocks: string[] = [];
  if (doc.hasDocumentEnv && doc.hasMaketitle) {
    serializedBlocks.push("\\maketitle");
  }

  for (const b of doc.blocks) {
    switch (b.type) {
      case "heading": {
        const cmd =
          b.level === 1
            ? "section"
            : b.level === 2
            ? "subsection"
            : "subsubsection";
        serializedBlocks.push(`\\${cmd}${b.starred ? "*" : ""}{${b.text}}`);
        break;
      }
      case "abstract": {
        serializedBlocks.push(
          `\\begin{abstract}\n${b.text}\n\\end{abstract}`
        );
        break;
      }
      case "paragraph": {
        serializedBlocks.push(b.text);
        break;
      }
      case "figure": {
        const lines = [
          `\\begin{figure}[${b.placement || "htbp"}]`,
          `  \\centering`,
          `  \\includegraphics[width=${b.width || "0.8\\textwidth"}]{${
            b.imagePath || "gambar.png"
          }}`,
        ];
        if (b.caption.trim()) lines.push(`  \\caption{${b.caption.trim()}}`);
        if (b.label.trim()) lines.push(`  \\label{${b.label.trim()}}`);
        lines.push(`\\end{figure}`);
        serializedBlocks.push(lines.join("\n"));
        break;
      }
      case "list": {
        const env = b.ordered ? "enumerate" : "itemize";
        const body = b.items.map((it) => `  \\item ${it}`).join("\n");
        serializedBlocks.push(`\\begin{${env}}\n${body}\n\\end{${env}}`);
        break;
      }
      case "equation": {
        if (b.numbered) {
          const labelLine = b.label.trim()
            ? `\n  \\label{${b.label.trim()}}`
            : "";
          serializedBlocks.push(
            `\\begin{equation}\n  ${b.formula}${labelLine}\n\\end{equation}`
          );
        } else {
          serializedBlocks.push(`\\[\n  ${b.formula}\n\\]`);
        }
        break;
      }
      case "table": {
        let raw = b.rawLatex;
        if (/\\caption\s*\{/.test(raw) && b.caption) {
          raw = replaceBalancedCommandArg(raw, "caption", b.caption);
        }
        serializedBlocks.push(raw);
        break;
      }
      case "raw": {
        serializedBlocks.push(b.rawLatex);
        break;
      }
    }
  }

  const bodyStr = serializedBlocks.join("\n\n");
  if (!doc.hasDocumentEnv) {
    return bodyStr + "\n";
  }
  return `${updatedPreamble}\n${bodyStr}\n\n${doc.postamble}`;
}

// ============================================================================
// Auto-Growing Textarea for Seamless "Click & Type on Rendered PDF Page" Feel
// ============================================================================

function AutoResizeTextarea({
  value,
  onChange,
  onFocus,
  onBlur,
  placeholder,
  className,
  textareaRef,
}: {
  value: string;
  onChange: (val: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
  textareaRef?: React.RefObject<HTMLTextAreaElement>;
}) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? internalRef;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value, ref]);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onFocus={onFocus}
      onBlur={onBlur}
      placeholder={placeholder}
      className={className}
    />
  );
}

/**
 * Renders formatted academic prose (bold, italic, inline math, clickable citations)
 * when a paragraph is not actively focused, so the document looks like a rendered PDF!
 */
function renderRenderedProse(
  text: string,
  onClickCite: (key: string) => void
): React.ReactNode {
  const cleaned = text.replace(/\n+/g, " ");
  const parts = cleaned.split(
    /(\\textbf\{[^{}]*\}|\\textit\{[^{}]*\}|\\emph\{[^{}]*\}|\\texttt\{[^{}]*\}|\\cite[a-z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}|\\ref\{[^{}]*\}|\$[^$]+\$)/g
  );
  return parts.map((part, idx) => {
    if (!part) return null;
    const boldM = /^\\textbf\{([^{}]*)\}$/.exec(part);
    if (boldM) {
      return (
        <strong key={idx} className="font-bold text-slate-950">
          {boldM[1]}
        </strong>
      );
    }
    const italicM = /^\\(?:textit|emph)\{([^{}]*)\}$/.exec(part);
    if (italicM) {
      return (
        <em key={idx} className="italic">
          {italicM[1]}
        </em>
      );
    }
    const ttM = /^\\texttt\{([^{}]*)\}$/.exec(part);
    if (ttM) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-100 px-1 py-0.2 font-mono text-[12px] text-slate-800"
        >
          {ttM[1]}
        </code>
      );
    }
    const refM = /^\\ref\{([^{}]*)\}$/.exec(part);
    if (refM) {
      return (
        <span
          key={idx}
          className="rounded bg-sky-50 px-1 font-sans text-[11px] font-semibold text-sky-700"
        >
          [{refM[1]}]
        </span>
      );
    }
    const citeM = /^\\cite[a-z]*\*?(?:\[[^\]]*\])*\{([^{}]*)\}$/.exec(part);
    if (citeM) {
      const keys = citeM[1]
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      return (
        <span key={idx} className="inline-flex items-center gap-0.5 mx-0.5">
          {keys.map((k) => (
            <button
              key={k}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClickCite(k);
              }}
              title={`Klik untuk AI Cek Sitasi [${k}] di PDF Sumber`}
              className="inline-flex items-center gap-0.5 rounded bg-amber-100/90 border border-amber-300 px-1.5 py-0.2 font-sans text-[11px] font-semibold text-amber-900 hover:bg-amber-200 transition"
            >
              [{k}]
            </button>
          ))}
        </span>
      );
    }
    if (part.startsWith("$") && part.endsWith("$")) {
      return (
        <span
          key={idx}
          className="mx-0.5 rounded bg-slate-100/80 px-1 font-serif italic text-[13.5px] text-slate-900"
        >
          {part.slice(1, -1)}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function parseTablePreviewRows(rawLatex: string): string[][] {
  const tabM = /\\begin\{tabular\}\{[^}]*\}([\s\S]*?)\\end\{tabular\}/.exec(
    rawLatex
  );
  if (!tabM) return [];
  return tabM[1]
    .replace(/\\(?:toprule|midrule|bottomrule|hline|cline\{[^}]*\})/g, "")
    .split("\\\\")
    .map((row) =>
      row
        .split("&")
        .map((cell) =>
          cell
            .replace(/\\multicolumn\{\d+\}\{[^}]*\}\{([^}]*)\}/g, "$1")
            .replace(/\\(?:textbf|textit|emph|texttt)\{([^}]*)\}/g, "$1")
            .replace(/\s+/g, " ")
            .trim()
        )
    )
    .filter((cells) => cells.some((c) => c.length > 0))
    .slice(0, 8);
}

// ============================================================================
// Main Beginner-Friendly Visual Paper Editor Component
// ============================================================================

interface VisualLatexEditorProps {
  file: ProjectFile;
  bibEntries: BibEntrySummary[];
  projectImages: ProjectFile[];
  theme: ThemeMode;
  onChangeContent: (fileId: string, value: string) => void;
  onVerifyCitation: (citation: DetectedCitation, chosenKey?: string) => void;
  onSwitchToCode: () => void;
}

export default function VisualLatexEditor({
  file,
  bibEntries,
  projectImages,
  theme,
  onChangeContent,
  onVerifyCitation,
  onSwitchToCode,
}: VisualLatexEditorProps) {
  const parsedDoc = useMemo(
    () => parseLatexDocument(file.content ?? ""),
    [file.content]
  );

  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [editingTableRawId, setEditingTableRawId] = useState<string | null>(
    null
  );
  const [citePickerBlockId, setCitePickerBlockId] = useState<string | null>(
    null
  );
  const [citeSearch, setCiteSearch] = useState("");
  const activeParaRef = useRef<HTMLTextAreaElement>(null);

  const commitDoc = (updater: (doc: ParsedLatexDocument) => ParsedLatexDocument) => {
    const nextDoc = updater(parsedDoc);
    const serialized = serializeLatexDocument(nextDoc);
    onChangeContent(file.id, serialized);
  };

  const updateBlock = (
    blockId: string,
    updater: (block: VisualBlock) => VisualBlock
  ) => {
    commitDoc((doc) => ({
      ...doc,
      blocks: doc.blocks.map((b) => (b.id === blockId ? updater(b) : b)),
    }));
  };

  const insertBlockAfter = (afterId: string | null, newBlock: VisualBlock) => {
    commitDoc((doc) => {
      const idx = afterId
        ? doc.blocks.findIndex((b) => b.id === afterId)
        : -1;
      const nextBlocks = [...doc.blocks];
      if (idx >= 0) {
        nextBlocks.splice(idx + 1, 0, newBlock);
      } else {
        // Insert before bibliography if present, else at end
        const bibIdx = nextBlocks.findIndex(
          (b) =>
            b.type === "raw" &&
            /\\(?:bibliography|bibliographystyle|printbibliography)\b/.test(
              b.rawLatex
            )
        );
        if (bibIdx >= 0) nextBlocks.splice(bibIdx, 0, newBlock);
        else nextBlocks.push(newBlock);
      }
      return { ...doc, blocks: nextBlocks };
    });
    setFocusedBlockId(newBlock.id);
  };

  const deleteBlock = (blockId: string) => {
    commitDoc((doc) => ({
      ...doc,
      blocks: doc.blocks.filter((b) => b.id !== blockId),
    }));
    if (focusedBlockId === blockId) setFocusedBlockId(null);
  };

  const moveBlock = (blockId: string, delta: -1 | 1) => {
    commitDoc((doc) => {
      const idx = doc.blocks.findIndex((b) => b.id === blockId);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= doc.blocks.length) return doc;
      const copy = [...doc.blocks];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return { ...doc, blocks: copy };
    });
  };

  const wrapParagraphSelection = (
    blockId: string,
    currentText: string,
    prefix: string,
    suffix: string,
    placeholder: string
  ) => {
    const el = activeParaRef.current;
    if (el && focusedBlockId === blockId) {
      const start = el.selectionStart ?? currentText.length;
      const end = el.selectionEnd ?? currentText.length;
      const selected = currentText.slice(start, end) || placeholder;
      const next =
        currentText.slice(0, start) +
        prefix +
        selected +
        suffix +
        currentText.slice(end);
      updateBlock(blockId, (b) =>
        b.type === "paragraph" ? { ...b, text: next } : b
      );
      return;
    }
    updateBlock(blockId, (b) =>
      b.type === "paragraph"
        ? { ...b, text: `${b.text} ${prefix}${placeholder}${suffix}`.trim() }
        : b
    );
  };

  const insertCitationIntoParagraph = (blockId: string, bibKey: string) => {
    updateBlock(blockId, (b) => {
      if (b.type !== "paragraph") return b;
      const el = activeParaRef.current;
      if (el && focusedBlockId === blockId) {
        const pos = el.selectionStart ?? b.text.length;
        const next =
          b.text.slice(0, pos) + ` \\cite{${bibKey}}` + b.text.slice(pos);
        return { ...b, text: next.replace(/\s+/g, " ") };
      }
      return { ...b, text: `${b.text.trimEnd()} \\cite{${bibKey}}` };
    });
    setCitePickerBlockId(null);
    setCiteSearch("");
  };

  // Pre-compute automatic academic numbering (Sections 1, 1.1, Figures 1, Tables 1)
  const blockNumbers = useMemo(() => {
    let h1 = 0;
    let h2 = 0;
    let h3 = 0;
    let figNum = 0;
    let tabNum = 0;
    let eqNum = 0;
    const map = new Map<string, string>();

    for (const b of parsedDoc.blocks) {
      if (b.type === "heading" && !b.starred) {
        if (b.level === 1) {
          h1++;
          h2 = 0;
          h3 = 0;
          map.set(b.id, `${h1}`);
        } else if (b.level === 2) {
          h2++;
          h3 = 0;
          map.set(b.id, `${h1}.${h2}`);
        } else {
          h3++;
          map.set(b.id, `${h1}.${h2}.${h3}`);
        }
      } else if (b.type === "figure") {
        figNum++;
        map.set(b.id, `${figNum}`);
      } else if (b.type === "table") {
        tabNum++;
        map.set(b.id, `${tabNum}`);
      } else if (b.type === "equation" && b.numbered) {
        eqNum++;
        map.set(b.id, `(${eqNum})`);
      }
    }
    return map;
  }, [parsedDoc.blocks]);

  const filteredBib = useMemo(() => {
    const q = citeSearch.trim().toLowerCase();
    if (!q) return bibEntries.slice(0, 12);
    return bibEntries
      .filter(
        (e) =>
          e.key.toLowerCase().includes(q) ||
          (e.title ?? "").toLowerCase().includes(q) ||
          (e.author ?? "").toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [bibEntries, citeSearch]);

  const defaultImagePath = useMemo(() => {
    const firstImg = projectImages[0];
    if (!firstImg) return "gambar.png";
    return firstImg.folder ? `${firstImg.folder}/${firstImg.name}` : firstImg.name;
  }, [projectImages]);

  const isDark = theme === "soft-dark";

  return (
    <div
      className={`flex flex-1 min-h-0 flex-col overflow-hidden ${
        isDark ? "bg-[#242b35]" : "bg-[#e5e2d9]"
      }`}
    >
      {/* Beginner-Friendly Quick-Insert Bar (No LaTeX Memorization Needed!) */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-subtle bg-panel px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 hidden sm:inline text-[10.5px] font-semibold text-muted uppercase tracking-wide">
            Tambah:
          </span>

          <button
            type="button"
            onClick={() =>
              insertBlockAfter(focusedBlockId, {
                id: `p-new-${Date.now()}`,
                type: "paragraph",
                text: "Tulis paragraf Anda di sini...",
                lineNumber: 1,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 font-medium text-main hover:border-accent hover:bg-hover transition"
          >
            <Pilcrow className="w-3 h-3 text-[#27b863]" />
            <span>Paragraf</span>
          </button>

          <button
            type="button"
            onClick={() =>
              insertBlockAfter(focusedBlockId, {
                id: `h1-new-${Date.now()}`,
                type: "heading",
                level: 1,
                starred: false,
                text: "Judul Bagian Baru",
                lineNumber: 1,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 font-medium text-main hover:border-accent hover:bg-hover transition"
          >
            <Heading1 className="w-3 h-3 text-sky-400" />
            <span>Bab</span>
          </button>

          <button
            type="button"
            onClick={() =>
              insertBlockAfter(focusedBlockId, {
                id: `h2-new-${Date.now()}`,
                type: "heading",
                level: 2,
                starred: false,
                text: "Sub-bagian Baru",
                lineNumber: 1,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 font-medium text-main hover:border-accent hover:bg-hover transition"
          >
            <Heading2 className="w-3 h-3 text-sky-400" />
            <span>Subbab</span>
          </button>

          <button
            type="button"
            onClick={() =>
              insertBlockAfter(focusedBlockId, {
                id: `fig-new-${Date.now()}`,
                type: "figure",
                imagePath: defaultImagePath,
                width: "0.8\\textwidth",
                caption: "Keterangan gambar di sini.",
                label: `fig:gambar_${Date.now().toString().slice(-3)}`,
                placement: "htbp",
                lineNumber: 1,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 font-medium text-main hover:border-accent hover:bg-hover transition"
          >
            <ImageIcon className="w-3 h-3 text-emerald-500" />
            <span>Gambar (Box)</span>
          </button>

          <button
            type="button"
            onClick={() =>
              insertBlockAfter(focusedBlockId, {
                id: `list-new-${Date.now()}`,
                type: "list",
                ordered: false,
                items: ["Poin pertama", "Poin kedua"],
                lineNumber: 1,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 font-medium text-main hover:border-accent hover:bg-hover transition"
          >
            <List className="w-3 h-3 text-amber-400" />
            <span>Daftar</span>
          </button>

          <button
            type="button"
            onClick={() =>
              insertBlockAfter(focusedBlockId, {
                id: `eq-new-${Date.now()}`,
                type: "equation",
                formula: "E = mc^2",
                label: `eq:rumus_${Date.now().toString().slice(-3)}`,
                numbered: true,
                lineNumber: 1,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 font-medium text-main hover:border-accent hover:bg-hover transition"
          >
            <Omega className="w-3 h-3 text-purple-400" />
            <span>Rumus</span>
          </button>

          <button
            type="button"
            onClick={() =>
              insertBlockAfter(focusedBlockId, {
                id: `tab-new-${Date.now()}`,
                type: "table",
                caption: "Ringkasan hasil percobaan.",
                label: `tab:tabel_${Date.now().toString().slice(-3)}`,
                rawLatex: `\\begin{table}[htbp]\n  \\centering\n  \\caption{Ringkasan hasil percobaan.}\n  \\begin{tabular}{lcc}\n    \\hline\n    Metode & Akurasi & Waktu (dtk) \\\\\n    \\hline\n    Baseline & 82,4\\% & 1,2 \\\\\n    Usulan & 91,7\\% & 0,9 \\\\\n    \\hline\n  \\end{tabular}\n  \\label{tab:tabel_${Date.now().toString().slice(-3)}}\n\\end{table}`,
                lineNumber: 1,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface px-2 py-1 font-medium text-main hover:border-accent hover:bg-hover transition"
          >
            <Table2 className="w-3 h-3 text-teal-400" />
            <span>Tabel</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onSwitchToCode}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-secondary hover:bg-hover hover:text-main transition"
          title="Lihat kode LaTeX mentah"
        >
          <Code2 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Lihat Kode</span>
        </button>
      </div>

      {/* Scrollable Rendered-PDF Paper Desk */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        {/* Realistic A4 Academic Paper Sheet */}
        <article
          style={{
            fontFamily:
              'Georgia, "Times New Roman", Cambria, "Liberation Serif", serif',
          }}
          className="mx-auto w-full max-w-[794px] min-h-[1040px] rounded-sm bg-white text-[#1a1a1a] shadow-[0_10px_36px_rgba(0,0,0,0.32)] ring-1 ring-black/10 px-8 sm:px-14 py-12 space-y-5"
        >
          {/* Paper Header: Editable Title, Author & Date (just like rendered LaTeX \maketitle) */}
          {parsedDoc.hasDocumentEnv && parsedDoc.hasTitleMacro && (
            <header className="text-center pb-5 mb-4 border-b border-slate-200 space-y-2">
              <AutoResizeTextarea
                value={parsedDoc.title}
                onChange={(val) => commitDoc((d) => ({ ...d, title: val }))}
                placeholder="Judul Dokumen Ilmiah..."
                className="w-full resize-none bg-transparent text-center text-[22px] sm:text-[25px] font-bold leading-snug text-slate-950 outline-none rounded px-2 py-1 hover:bg-slate-50 focus:bg-emerald-50/40 focus:ring-1 focus:ring-emerald-400/60 transition"
              />
              <input
                type="text"
                value={parsedDoc.author}
                onChange={(e) =>
                  commitDoc((d) => ({ ...d, author: e.target.value }))
                }
                placeholder="Nama Penulis"
                className="w-full bg-transparent text-center text-[14px] text-slate-700 outline-none rounded px-2 py-0.5 hover:bg-slate-50 focus:bg-emerald-50/40 focus:ring-1 focus:ring-emerald-400/60 transition"
              />
              <input
                type="text"
                value={parsedDoc.date}
                onChange={(e) =>
                  commitDoc((d) => ({ ...d, date: e.target.value }))
                }
                placeholder="\\today"
                className="w-full bg-transparent text-center text-[12.5px] text-slate-500 outline-none rounded px-2 py-0.5 hover:bg-slate-50 focus:bg-emerald-50/40 focus:ring-1 focus:ring-emerald-400/60 transition"
              />
            </header>
          )}

          {/* Empty Paper Onboarding Prompt for Beginners */}
          {parsedDoc.blocks.filter(
            (b) => !(b.type === "raw" && !b.summary)
          ).length === 0 && (
            <div className="my-12 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 p-8 text-center font-sans space-y-3">
              <Sparkles className="w-7 h-7 text-emerald-600 mx-auto" />
              <div className="text-sm font-bold text-slate-800">
                Halaman Dokumen Siap Ditulis
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Klik tombol <strong>+ Bab</strong> atau{" "}
                <strong>+ Paragraf</strong> di bilah atas untuk mulai menulis
                layaknya di halaman PDF — tanpa perlu menghafal kode LaTeX.
              </p>
            </div>
          )}

          {/* Rendered Academic Document Blocks */}
          {parsedDoc.blocks.map((block) => {
            // Keep pure comment blocks intact in serialized LaTeX without cluttering the visual PDF page
            if (block.type === "raw" && !block.summary) {
              return null;
            }

            const isFocused = focusedBlockId === block.id;
            const autoNum = blockNumbers.get(block.id);

            const renderBlockControls = () => (
              <div className="flex items-center gap-0.5 font-sans">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    moveBlock(block.id, -1);
                  }}
                  title="Pindah ke atas"
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    moveBlock(block.id, 1);
                  }}
                  title="Pindah ke bawah"
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteBlock(block.id);
                  }}
                  title="Hapus blok ini"
                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );

            // 1. HEADING (Section / Subsection / Subsubsection)
            if (block.type === "heading") {
              const sizeCls =
                block.level === 1
                  ? "text-[18px] font-bold pt-3 text-slate-950"
                  : block.level === 2
                  ? "text-[15.5px] font-bold pt-2 text-slate-900"
                  : "text-[14px] font-semibold pt-1 text-slate-800";

              return (
                <div
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative flex items-baseline gap-2.5 rounded-md px-2 py-1 -mx-2 transition ${
                    isFocused
                      ? "bg-emerald-50/40 ring-1 ring-emerald-400/60"
                      : "hover:bg-slate-50"
                  }`}
                >
                  {autoNum && (
                    <span className={`${sizeCls} shrink-0 select-none`}>
                      {autoNum}
                    </span>
                  )}
                  <input
                    type="text"
                    value={block.text}
                    onFocus={() => setFocusedBlockId(block.id)}
                    onChange={(e) =>
                      updateBlock(block.id, (b) =>
                        b.type === "heading"
                          ? { ...b, text: e.target.value }
                          : b
                      )
                    }
                    className={`flex-1 min-w-0 bg-transparent outline-none ${sizeCls}`}
                  />
                  <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition shrink-0">
                    {renderBlockControls()}
                  </div>
                </div>
              );
            }

            // 2. ABSTRACT
            if (block.type === "abstract") {
              return (
                <div
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative mx-4 sm:mx-8 my-3 rounded-lg px-5 py-4 transition ${
                    isFocused
                      ? "bg-emerald-50/40 ring-1 ring-emerald-400/60"
                      : "bg-slate-50/70 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="w-8" />
                    <div className="text-[13px] font-bold tracking-wide text-slate-900">
                      Abstract
                    </div>
                    <div className="opacity-0 group-hover:opacity-100 transition">
                      {renderBlockControls()}
                    </div>
                  </div>
                  <AutoResizeTextarea
                    value={block.text}
                    onFocus={() => setFocusedBlockId(block.id)}
                    onChange={(val) =>
                      updateBlock(block.id, (b) =>
                        b.type === "abstract" ? { ...b, text: val } : b
                      )
                    }
                    className="w-full resize-none bg-transparent text-[13px] leading-relaxed text-justify text-slate-800 outline-none"
                  />
                </div>
              );
            }

            // 3. PARAGRAPH (Rendered PDF prose + Click to Edit + Inline Beginner Formatting & Citation Picker)
            if (block.type === "paragraph") {
              const handleVisualCite = (key: string) => {
                onVerifyCitation(
                  {
                    sentence: block.text,
                    citationKeys: [key],
                    activeKey: key,
                    startOffset: 0,
                    endOffset: block.text.length,
                    lineNumber: block.lineNumber,
                  },
                  key
                );
              };

              return (
                <div
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative rounded-md px-2.5 py-1.5 -mx-2.5 transition ${
                    isFocused
                      ? "bg-emerald-50/35 ring-1 ring-emerald-500/50"
                      : "hover:bg-slate-50/90 cursor-text"
                  }`}
                >
                  {/* Floating Inline Formatting Mini-Bar when editing this paragraph */}
                  {isFocused && (
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 shadow-xs font-sans text-[11px]">
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            wrapParagraphSelection(
                              block.id,
                              block.text,
                              "\\textbf{",
                              "}",
                              "teks tebal"
                            )
                          }
                          title="Tebal"
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-700 hover:bg-slate-100 font-semibold"
                        >
                          <Bold className="w-3 h-3" />
                          <span>Tebal</span>
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            wrapParagraphSelection(
                              block.id,
                              block.text,
                              "\\textit{",
                              "}",
                              "teks miring"
                            )
                          }
                          title="Miring"
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-700 hover:bg-slate-100"
                        >
                          <Italic className="w-3 h-3" />
                          <span>Miring</span>
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            wrapParagraphSelection(
                              block.id,
                              block.text,
                              "$",
                              "$",
                              "x^2"
                            )
                          }
                          title="Rumus singkat"
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-700 hover:bg-slate-100"
                        >
                          <Omega className="w-3 h-3" />
                          <span>Rumus</span>
                        </button>

                        {/* Searchable Beginner Citation Picker */}
                        <div className="relative">
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              setCitePickerBlockId((p) =>
                                p === block.id ? null : block.id
                              )
                            }
                            className="inline-flex items-center gap-1 rounded bg-amber-50 border border-amber-300 px-2 py-0.5 font-semibold text-amber-800 hover:bg-amber-100 transition"
                          >
                            <Quote className="w-3 h-3" />
                            <span>+ Sitasi</span>
                          </button>

                          {citePickerBlockId === block.id && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute left-0 top-full mt-1 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-xl z-40 space-y-1.5"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={citeSearch}
                                onChange={(e) => setCiteSearch(e.target.value)}
                                placeholder="Cari referensi di .bib..."
                                className="w-full rounded-md border border-slate-300 px-2.5 py-1 text-xs text-slate-800 outline-none focus:border-emerald-500"
                              />
                              <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
                                {filteredBib.length === 0 ? (
                                  <div className="py-3 text-center text-[11px] text-slate-400">
                                    Belum ada referensi di file .bib.
                                  </div>
                                ) : (
                                  filteredBib.map((entry) => (
                                    <button
                                      key={entry.key}
                                      type="button"
                                      onClick={() =>
                                        insertCitationIntoParagraph(
                                          block.id,
                                          entry.key
                                        )
                                      }
                                      className="w-full py-1.5 px-2 text-left hover:bg-emerald-50 rounded transition"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-mono text-[11px] font-bold text-emerald-700">
                                          {entry.key}
                                        </span>
                                        {entry.year && (
                                          <span className="text-[10px] text-slate-400">
                                            {entry.year}
                                          </span>
                                        )}
                                      </div>
                                      {entry.title && (
                                        <div className="truncate text-[10.5px] text-slate-600">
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
                      </div>

                      {renderBlockControls()}
                    </div>
                  )}

                  {isFocused ? (
                    <AutoResizeTextarea
                      textareaRef={activeParaRef}
                      value={block.text}
                      onChange={(val) =>
                        updateBlock(block.id, (b) =>
                          b.type === "paragraph" ? { ...b, text: val } : b
                        )
                      }
                      placeholder="Ketik isi paragraf di sini..."
                      className="w-full resize-none bg-transparent text-[14.5px] leading-[1.75] text-justify text-slate-900 outline-none"
                    />
                  ) : (
                    <p className="text-[14.5px] leading-[1.75] text-justify text-slate-900">
                      {renderRenderedProse(block.text, handleVisualCite)}
                    </p>
                  )}
                </div>
              );
            }

            // 4. FIGURE — BOUNDING BOX ONLY (Per User Requirement #2!)
            if (block.type === "figure") {
              const widthPct = block.width.includes("0.5")
                ? "55%"
                : block.width.includes("0.6")
                ? "65%"
                : block.width.includes("0.7")
                ? "75%"
                : block.width.includes("1.0") || block.width === "\\textwidth"
                ? "100%"
                : "85%";

              return (
                <figure
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative my-4 rounded-xl p-3 transition ${
                    isFocused
                      ? "bg-emerald-50/30 ring-1 ring-emerald-400/70"
                      : "hover:bg-slate-50/80"
                  }`}
                >
                  <div className="flex items-center justify-end mb-1.5 opacity-0 group-hover:opacity-100 transition">
                    {renderBlockControls()}
                  </div>

                  {/* Clean Academic Dashed Bounding Box (NO heavy image rendering) */}
                  <div
                    style={{ width: widthPct }}
                    className="mx-auto flex min-h-[150px] flex-col items-center justify-center gap-2.5 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50/90 px-5 py-6 text-center font-sans transition-all"
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-emerald-600 shadow-2xs">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Bounding Box Gambar · Gambar {autoNum || ""}
                      </div>
                      <div className="mt-1 font-mono text-xs font-semibold text-slate-800">
                        {block.imagePath}
                      </div>
                    </div>

                    {/* Beginner Controls: Pick project image & adjust paper width */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-1 flex flex-wrap items-center justify-center gap-2 text-[11px]"
                    >
                      {projectImages.length > 0 ? (
                        <select
                          value={block.imagePath}
                          onChange={(e) =>
                            updateBlock(block.id, (b) =>
                              b.type === "figure"
                                ? { ...b, imagePath: e.target.value }
                                : b
                            )
                          }
                          className="max-w-[200px] rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700 outline-none focus:border-emerald-500"
                        >
                          {!projectImages.some(
                            (img) =>
                              (img.folder
                                ? `${img.folder}/${img.name}`
                                : img.name) === block.imagePath
                          ) && (
                            <option value={block.imagePath}>
                              {block.imagePath}
                            </option>
                          )}
                          {projectImages.map((img) => {
                            const rel = img.folder
                              ? `${img.folder}/${img.name}`
                              : img.name;
                            return (
                              <option key={img.id} value={rel}>
                                {rel}
                              </option>
                            );
                          })}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={block.imagePath}
                          onChange={(e) =>
                            updateBlock(block.id, (b) =>
                              b.type === "figure"
                                ? { ...b, imagePath: e.target.value }
                                : b
                            )
                          }
                          placeholder="path/gambar.png"
                          className="w-44 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700 outline-none focus:border-emerald-500"
                        />
                      )}

                      <div className="inline-flex rounded border border-slate-300 bg-white p-0.5 text-[10px]">
                        {(
                          [
                            ["0.5\\textwidth", "50%"],
                            ["0.7\\textwidth", "70%"],
                            ["0.85\\textwidth", "85%"],
                            ["1.0\\textwidth", "100%"],
                          ] as const
                        ).map(([wVal, wLabel]) => (
                          <button
                            key={wVal}
                            type="button"
                            onClick={() =>
                              updateBlock(block.id, (b) =>
                                b.type === "figure" ? { ...b, width: wVal } : b
                              )
                            }
                            className={`rounded px-1.5 py-0.5 font-semibold transition ${
                              block.width === wVal
                                ? "bg-emerald-600 text-white"
                                : "text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            {wLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Editable Academic Caption under Bounding Box */}
                  <figcaption className="mt-2.5 flex items-baseline justify-center gap-1.5 text-center text-[13px] text-slate-700">
                    <span className="font-bold shrink-0">
                      Gambar {autoNum || ""}:
                    </span>
                    <input
                      type="text"
                      value={block.caption}
                      onFocus={() => setFocusedBlockId(block.id)}
                      onChange={(e) =>
                        updateBlock(block.id, (b) =>
                          b.type === "figure"
                            ? { ...b, caption: e.target.value }
                            : b
                        )
                      }
                      placeholder="Tulis keterangan gambar di sini..."
                      className="min-w-[220px] max-w-lg flex-1 bg-transparent text-center outline-none rounded px-1.5 py-0.5 hover:bg-slate-100 focus:bg-white focus:ring-1 focus:ring-emerald-400"
                    />
                  </figcaption>
                </figure>
              );
            }

            // 5. BULLET / NUMBERED LIST
            if (block.type === "list") {
              return (
                <div
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative rounded-lg px-3 py-2 -mx-2 transition ${
                    isFocused
                      ? "bg-emerald-50/35 ring-1 ring-emerald-400/60"
                      : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1 font-sans">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateBlock(block.id, (b) =>
                          b.type === "list"
                            ? { ...b, ordered: !b.ordered }
                            : b
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 hover:bg-slate-200"
                    >
                      {block.ordered ? (
                        <>
                          <ListOrdered className="w-3 h-3" />
                          <span>Daftar Bernomor</span>
                        </>
                      ) : (
                        <>
                          <List className="w-3 h-3" />
                          <span>Daftar Butir</span>
                        </>
                      )}
                    </button>
                    <div className="opacity-0 group-hover:opacity-100 transition">
                      {renderBlockControls()}
                    </div>
                  </div>

                  <div className="space-y-1.5 pl-4">
                    {block.items.map((itemText, idx) => (
                      <div key={idx} className="flex items-baseline gap-2">
                        <span className="text-[13.5px] font-semibold text-slate-600 select-none shrink-0 w-4 text-right">
                          {block.ordered ? `${idx + 1}.` : "•"}
                        </span>
                        <AutoResizeTextarea
                          value={itemText}
                          onFocus={() => setFocusedBlockId(block.id)}
                          onChange={(val) =>
                            updateBlock(block.id, (b) => {
                              if (b.type !== "list") return b;
                              const nextItems = [...b.items];
                              nextItems[idx] = val;
                              return { ...b, items: nextItems };
                            })
                          }
                          className="flex-1 resize-none bg-transparent text-[14px] leading-relaxed text-slate-900 outline-none"
                        />
                        {block.items.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              updateBlock(block.id, (b) =>
                                b.type === "list"
                                  ? {
                                      ...b,
                                      items: b.items.filter(
                                        (_, j) => j !== idx
                                      ),
                                    }
                                  : b
                              )
                            }
                            className="p-0.5 text-slate-300 hover:text-rose-500 font-sans"
                            title="Hapus butir"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        updateBlock(block.id, (b) =>
                          b.type === "list"
                            ? { ...b, items: [...b.items, "Poin baru..."] }
                            : b
                        )
                      }
                      className="mt-1 ml-6 inline-flex items-center gap-1 rounded px-2 py-0.5 font-sans text-[11px] font-medium text-emerald-700 hover:bg-emerald-50"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Tambah Poin</span>
                    </button>
                  </div>
                </div>
              );
            }

            // 6. EQUATION BOX (with beginner math symbol chips)
            if (block.type === "equation") {
              return (
                <div
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative my-3 rounded-lg border px-4 py-3 transition ${
                    isFocused
                      ? "border-emerald-400 bg-emerald-50/25"
                      : "border-slate-200 bg-slate-50/70 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5 font-sans">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                      Persamaan Matematika {autoNum || ""}
                    </span>
                    <div className="flex items-center gap-1">
                      {isFocused &&
                        (
                          [
                            ["\\frac{a}{b}", "a/b"],
                            ["\\sum_{i=1}^{n}", "Σ"],
                            ["\\sqrt{x}", "√x"],
                            ["x^{2}", "x²"],
                            ["\\alpha", "α"],
                            ["\\pm", "±"],
                          ] as const
                        ).map(([sym, lbl]) => (
                          <button
                            key={lbl}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              updateBlock(block.id, (b) =>
                                b.type === "equation"
                                  ? { ...b, formula: `${b.formula} ${sym}`.trim() }
                                  : b
                              )
                            }
                            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-100"
                          >
                            {lbl}
                          </button>
                        ))}
                      {renderBlockControls()}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <AutoResizeTextarea
                      value={block.formula}
                      onFocus={() => setFocusedBlockId(block.id)}
                      onChange={(val) =>
                        updateBlock(block.id, (b) =>
                          b.type === "equation" ? { ...b, formula: val } : b
                        )
                      }
                      className="flex-1 resize-none bg-transparent text-center font-mono text-[13.5px] text-slate-900 outline-none"
                    />
                    {autoNum && (
                      <span className="text-sm text-slate-500 shrink-0">
                        {autoNum}
                      </span>
                    )}
                  </div>
                </div>
              );
            }

            // 7. ACADEMIC TABLE CARD (Visual Grid Preview + Editable Caption + Safe Raw Editor)
            if (block.type === "table") {
              const rows = parseTablePreviewRows(block.rawLatex);
              const isEditingRaw = editingTableRawId === block.id;
              return (
                <div
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative my-4 rounded-xl border p-3.5 transition ${
                    isFocused
                      ? "border-emerald-400 bg-emerald-50/20"
                      : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2 font-sans">
                    <div className="flex items-baseline gap-1.5 flex-1 min-w-0">
                      <span className="text-xs font-bold text-slate-800 shrink-0">
                        Tabel {autoNum || ""}:
                      </span>
                      <input
                        type="text"
                        value={block.caption}
                        onChange={(e) =>
                          updateBlock(block.id, (b) =>
                            b.type === "table"
                              ? { ...b, caption: e.target.value }
                              : b
                          )
                        }
                        placeholder="Judul tabel..."
                        className="flex-1 min-w-0 bg-transparent text-xs text-slate-700 outline-none rounded px-1 py-0.5 hover:bg-slate-100 focus:bg-white focus:ring-1 focus:ring-emerald-400"
                      />
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTableRawId((p) =>
                            p === block.id ? null : block.id
                          )
                        }
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 hover:bg-slate-100"
                      >
                        {isEditingRaw ? "Tutup Kode" : "Edit Isi Tabel"}
                      </button>
                      {renderBlockControls()}
                    </div>
                  </div>

                  {isEditingRaw ? (
                    <textarea
                      rows={7}
                      value={block.rawLatex}
                      onChange={(e) =>
                        updateBlock(block.id, (b) =>
                          b.type === "table"
                            ? { ...b, rawLatex: e.target.value }
                            : b
                        )
                      }
                      className="w-full rounded-md border border-slate-300 bg-slate-50 p-2 font-mono text-[11px] text-slate-800 outline-none focus:border-emerald-500"
                    />
                  ) : rows.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-[12px] border-y-2 border-slate-800">
                        <tbody>
                          {rows.map((cells, rIdx) => (
                            <tr
                              key={rIdx}
                              className={
                                rIdx === 0
                                  ? "border-b border-slate-400 font-bold bg-slate-50"
                                  : "border-b border-slate-100"
                              }
                            >
                              {cells.map((c, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-2.5 py-1.5 text-slate-800"
                                >
                                  {c}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 py-4 text-center font-sans text-xs text-slate-500">
                      Bounding Box Tabel LaTeX (klik <strong>Edit Isi Tabel</strong> untuk mengubah baris/kolom)
                    </div>
                  )}
                </div>
              );
            }

            // 8. SPECIAL LATEX MARKERS (\newpage, \bibliography, \lstinputlisting, etc.)
            return (
              <div
                key={block.id}
                className="group flex items-center justify-between gap-2 rounded-md border border-dashed border-slate-200 bg-slate-50/80 px-3 py-1.5 font-sans text-[11px] text-slate-500"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  {block.summary.includes("Daftar Pustaka") ? (
                    <BookOpen className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : (
                    <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <span className="truncate font-medium">{block.summary}</span>
                </span>
                <div className="opacity-0 group-hover:opacity-100 transition shrink-0">
                  {renderBlockControls()}
                </div>
              </div>
            );
          })}
        </article>
      </div>
    </div>
  );
}

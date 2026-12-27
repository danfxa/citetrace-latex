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
import {
  buildLabelNumberMap,
  KatexMath,
  RenderedLatexProse,
} from "@/lib/latexVisualRenderer";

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
      envName: string;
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
      type: "callout";
      envName: string;
      title: string;
      text: string;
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
    return "Pemisah Halaman";
  }
  if (/^\\tableofcontents\b/.test(trimmed)) {
    return "Daftar Isi Otomatis";
  }
  if (/^\\listoffigures\b/.test(trimmed)) {
    return "Daftar Gambar Otomatis";
  }
  if (/^\\listoftables\b/.test(trimmed)) {
    return "Daftar Tabel Otomatis";
  }
  if (/^\\(?:bibliography|printbibliography)\b/.test(trimmed)) {
    const m = /\\bibliography\{([^}]+)\}/.exec(trimmed);
    return m ? `Daftar Pustaka (${m[1]}.bib)` : "Daftar Pustaka Otomatis";
  }
  if (/^\\bibliographystyle\b/.test(trimmed)) {
    return ""; // Hide style directive silently while preserving verbatim in LaTeX
  }
  if (/\\lstinputlisting/.test(trimmed)) {
    const m = /\\lstinputlisting(?:\[[^\]]*\])?\{([^}]+)\}/.exec(trimmed);
    return m ? `Lampiran Kode Sumber: ${m[1]}` : "Lampiran Kode Sumber";
  }
  if (/^\\(?:addcontentsline|vspace|hspace|noindent|thispagestyle|pagestyle)\b/.test(trimmed)) {
    return ""; // Keep silently in LaTeX without cluttering visual paper
  }
  if (/^\\(?:input|include)\{/.test(trimmed)) {
    const m = /\\(?:input|include)\{([^}]+)\}/.exec(trimmed);
    return m ? `Sisipan Sub-dokumen: ${m[1]}` : "Sisipan Sub-dokumen";
  }
  if (/^\\appendix\b/.test(trimmed)) {
    return "Lampiran (Appendix)";
  }
  return "";
}

const CALLOUT_LABELS: Record<string, string> = {
  theorem: "Teorema",
  lemma: "Lema",
  proposition: "Proposisi",
  corollary: "Akibat",
  definition: "Definisi",
  remark: "Catatan",
  proof: "Bukti",
  quote: "Kutipan",
  quotation: "Kutipan",
  center: "",
};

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

    // Comment lines: preserved verbatim silently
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

    // Environment blocks (supports equation, align, gather, multline, figure, table, itemize, enumerate, abstract, theorem, proof, quote, center, etc.)
    const envMatch =
      /^\\begin\{(abstract|figure\*?|table\*?|itemize|enumerate|equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?|theorem|lemma|proposition|corollary|definition|remark|proof|quote|quotation|center)\}/.exec(
        trimmed
      );
    if (envMatch) {
      flushParagraph();
      const envName = envMatch[1];
      const endTag = `\\end{${envName}}`;
      const envLines = [rawLine];
      let depth = 1;
      if (rawLine.includes(endTag)) depth = 0;

      while (depth > 0 && i + 1 < lines.length) {
        i++;
        const l = lines[i];
        envLines.push(l);
        if (l.includes(`\\begin{${envName}}`)) depth++;
        if (l.includes(endTag)) depth--;
      }

      const fullEnv = envLines.join("\n");
      const escapedEnv = envName.replace("*", "\\*");
      const inner = fullEnv
        .replace(
          new RegExp(`^\\s*\\\\begin\\{${escapedEnv}\\}(?:\\[[^\\]]*\\])?`),
          ""
        )
        .replace(new RegExp(`\\\\end\\{${escapedEnv}\\}\\s*$`), "")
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
          .split(/(?:^|\n)\s*\\item(?:\[[^\]]*\])?\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
        blocks.push({
          id: nextId("list"),
          type: "list",
          ordered: envName === "enumerate",
          items: items.length > 0 ? items : ["Butir pertama"],
          lineNumber: lineNum,
        });
      } else if (
        /^(?:equation|align|gather|multline|eqnarray)\*?$/.test(envName)
      ) {
        const label = extractBalancedCommandArg(inner, "label");
        const formula = inner.replace(/\\label\{[^}]*\}/g, "").trim();
        blocks.push({
          id: nextId("eq"),
          type: "equation",
          envName,
          formula,
          label,
          numbered: !envName.endsWith("*"),
          lineNumber: lineNum,
        });
      } else {
        const optTitleM = new RegExp(
          `\\\\begin\\{${escapedEnv}\\}\\[([^\\]]+)\\]`
        ).exec(fullEnv);
        blocks.push({
          id: nextId("call"),
          type: "callout",
          envName,
          title: optTitleM?.[1] ?? CALLOUT_LABELS[envName] ?? envName,
          text: inner,
          lineNumber: lineNum,
        });
      }
      i++;
      continue;
    }

    // Display math \[ ... \] or $$ ... $$
    if (trimmed.startsWith("\\[") || trimmed.startsWith("$$")) {
      flushParagraph();
      const isDollar = trimmed.startsWith("$$");
      const closeTok = isDollar ? "$$" : "\\]";
      const mathLines = [rawLine];
      const alreadyClosed = isDollar
        ? trimmed.length > 2 && trimmed.slice(2).includes("$$")
        : trimmed.includes("\\]");

      if (!alreadyClosed) {
        while (i + 1 < lines.length && !lines[i + 1].includes(closeTok)) {
          i++;
          mathLines.push(lines[i]);
        }
        if (i + 1 < lines.length) {
          i++;
          mathLines.push(lines[i]);
        }
      }

      const rawMath = mathLines.join("\n").trim();
      const formula = rawMath.slice(2, rawMath.length - 2).trim();
      blocks.push({
        id: nextId("eq"),
        type: "equation",
        envName: isDollar ? "$$" : "\\[",
        formula,
        label: "",
        numbered: false,
        lineNumber: lineNum,
      });
      i++;
      continue;
    }

    // Standalone structural commands
    if (
      /^\\(?:newpage|clearpage|pagebreak|tableofcontents|listoffigures|listoftables|bibliographystyle|bibliography|printbibliography|addcontentsline|lstinputlisting|input|include|vspace|hspace|noindent|appendix|thispagestyle|pagestyle)\b/.test(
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
        if (b.envName === "\\[") {
          serializedBlocks.push(`\\[\n  ${b.formula}\n\\]`);
        } else if (b.envName === "$$") {
          serializedBlocks.push(`$$\n  ${b.formula}\n$$`);
        } else {
          const env = b.envName || (b.numbered ? "equation" : "equation*");
          const labelLine = b.label.trim()
            ? `\n  \\label{${b.label.trim()}}`
            : "";
          serializedBlocks.push(
            `\\begin{${env}}\n  ${b.formula}${labelLine}\n\\end{${env}}`
          );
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
      case "callout": {
        serializedBlocks.push(
          `\\begin{${b.envName}}\n${b.text}\n\\end{${b.envName}}`
        );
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

function AutoResizeTextarea({
  value,
  onChange,
  onFocus,
  onBlur,
  placeholder,
  className,
  autoFocus,
  textareaRef,
}: {
  value: string;
  onChange: (val: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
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
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onFocus={onFocus}
      onBlur={onBlur}
      placeholder={placeholder}
      className={className}
    />
  );
}

function parseTablePreviewRows(rawLatex: string): string[][] {
  const tabM = /\\begin\{tabular\*?\}(?:\{[^}]*\})?\{[^}]*\}([\s\S]*?)\\end\{tabular\*?\}/.exec(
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
            .replace(/\s+/g, " ")
            .trim()
        )
    )
    .filter((cells) => cells.some((c) => c.length > 0))
    .slice(0, 10);
}

// ============================================================================
// Main Beginner-Friendly Visual Paper Editor Component (Zero Raw Backslashes!)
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

  // Full document label->number map so \eqref{eq:log1p} renders as (1), \ref{tab:...} as 2, etc.
  const labelMap = useMemo(
    () => buildLabelNumberMap(file.content ?? ""),
    [file.content]
  );

  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [editingHeaderField, setEditingHeaderField] = useState<
    "title" | "author" | "date" | null
  >(null);
  const [editingListItemKey, setEditingListItemKey] = useState<string | null>(
    null
  );
  const [editingCaptionBlockId, setEditingCaptionBlockId] = useState<
    string | null
  >(null);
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

  const makeCiteVerifier = (text: string, lineNumber: number) => (key: string) => {
    onVerifyCitation(
      {
        sentence: text,
        citationKeys: [key],
        activeKey: key,
        startOffset: 0,
        endOffset: text.length,
        lineNumber,
      },
      key
    );
  };

  return (
    <div
      className={`flex flex-1 min-h-0 flex-col overflow-hidden ${
        isDark ? "bg-[#242b35]" : "bg-[#e5e2d9]"
      }`}
    >
      {/* Beginner-Friendly Quick-Insert Bar */}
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
                envName: "equation",
                formula: "x'_{ij} = \\log(1 + x_{ij})",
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
      <div
        onClick={() => {
          setFocusedBlockId(null);
          setEditingHeaderField(null);
          setEditingListItemKey(null);
          setEditingCaptionBlockId(null);
          setCitePickerBlockId(null);
        }}
        className="flex-1 overflow-y-auto px-4 sm:px-8 py-6"
      >
        {/* Realistic A4 Academic Paper Sheet */}
        <article
          onClick={(e) => e.stopPropagation()}
          style={{
            fontFamily:
              'Georgia, "Times New Roman", Cambria, "Liberation Serif", serif',
          }}
          className="mx-auto w-full max-w-[794px] min-h-[1040px] rounded-sm bg-white text-[#1a1a1a] shadow-[0_10px_36px_rgba(0,0,0,0.32)] ring-1 ring-black/10 px-8 sm:px-14 py-12 space-y-5"
        >
          {/* Paper Header: Rendered Title, Author & Date (click to edit, zero raw \) */}
          {parsedDoc.hasDocumentEnv && parsedDoc.hasTitleMacro && (
            <header className="text-center pb-5 mb-4 border-b border-slate-200 space-y-2">
              {editingHeaderField === "title" ? (
                <AutoResizeTextarea
                  autoFocus
                  value={parsedDoc.title}
                  onBlur={() => setEditingHeaderField(null)}
                  onChange={(val) => commitDoc((d) => ({ ...d, title: val }))}
                  placeholder="Judul Dokumen Ilmiah..."
                  className="w-full resize-none bg-emerald-50/40 text-center text-[22px] sm:text-[25px] font-bold leading-snug text-slate-950 outline-none rounded px-2 py-1 ring-1 ring-emerald-400/70"
                />
              ) : (
                <div
                  onClick={() => setEditingHeaderField("title")}
                  title="Klik untuk mengedit judul"
                  className="cursor-text rounded px-2 py-1 text-[22px] sm:text-[25px] font-bold leading-snug text-slate-950 hover:bg-slate-50 transition"
                >
                  <RenderedLatexProse
                    text={parsedDoc.title || "Judul Dokumen Ilmiah"}
                    labelMap={labelMap}
                  />
                </div>
              )}

              {editingHeaderField === "author" ? (
                <input
                  type="text"
                  autoFocus
                  value={parsedDoc.author}
                  onBlur={() => setEditingHeaderField(null)}
                  onChange={(e) =>
                    commitDoc((d) => ({ ...d, author: e.target.value }))
                  }
                  placeholder="Nama Penulis"
                  className="w-full bg-emerald-50/40 text-center text-[14px] text-slate-700 outline-none rounded px-2 py-0.5 ring-1 ring-emerald-400/70"
                />
              ) : (
                <div
                  onClick={() => setEditingHeaderField("author")}
                  title="Klik untuk mengedit penulis"
                  className="cursor-text rounded px-2 py-0.5 text-[14px] text-slate-700 hover:bg-slate-50 transition"
                >
                  <RenderedLatexProse
                    text={parsedDoc.author || "Nama Penulis"}
                    labelMap={labelMap}
                  />
                </div>
              )}

              {editingHeaderField === "date" ? (
                <input
                  type="text"
                  autoFocus
                  value={parsedDoc.date}
                  onBlur={() => setEditingHeaderField(null)}
                  onChange={(e) =>
                    commitDoc((d) => ({ ...d, date: e.target.value }))
                  }
                  placeholder="Tanggal"
                  className="w-full bg-emerald-50/40 text-center text-[12.5px] text-slate-500 outline-none rounded px-2 py-0.5 ring-1 ring-emerald-400/70"
                />
              ) : (
                <div
                  onClick={() => setEditingHeaderField("date")}
                  title="Klik untuk mengedit tanggal"
                  className="cursor-text rounded px-2 py-0.5 text-[12.5px] text-slate-500 hover:bg-slate-50 transition"
                >
                  <RenderedLatexProse
                    text={parsedDoc.date || "\\today"}
                    labelMap={labelMap}
                  />
                </div>
              )}
            </header>
          )}

          {/* Empty Paper Onboarding Prompt */}
          {parsedDoc.blocks.filter((b) => !(b.type === "raw" && !b.summary))
            .length === 0 && (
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

            // 1. HEADING (Rendered clean serif with italics/math, click to edit!)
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
                      : "hover:bg-slate-50 cursor-text"
                  }`}
                >
                  {autoNum && (
                    <span className={`${sizeCls} shrink-0 select-none`}>
                      {autoNum}
                    </span>
                  )}
                  {isFocused ? (
                    <input
                      type="text"
                      autoFocus
                      value={block.text}
                      onChange={(e) =>
                        updateBlock(block.id, (b) =>
                          b.type === "heading"
                            ? { ...b, text: e.target.value }
                            : b
                        )
                      }
                      className={`flex-1 min-w-0 bg-transparent outline-none ${sizeCls}`}
                    />
                  ) : (
                    <div className={`flex-1 min-w-0 ${sizeCls}`}>
                      <RenderedLatexProse
                        text={block.text}
                        labelMap={labelMap}
                      />
                    </div>
                  )}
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
                      : "bg-slate-50/70 hover:bg-slate-50 cursor-text"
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
                  {isFocused ? (
                    <AutoResizeTextarea
                      autoFocus
                      value={block.text}
                      onChange={(val) =>
                        updateBlock(block.id, (b) =>
                          b.type === "abstract" ? { ...b, text: val } : b
                        )
                      }
                      className="w-full resize-none bg-transparent text-[13px] leading-relaxed text-justify text-slate-800 outline-none"
                    />
                  ) : (
                    <RenderedLatexProse
                      text={block.text}
                      labelMap={labelMap}
                      onClickCite={makeCiteVerifier(
                        block.text,
                        block.lineNumber
                      )}
                      className="text-[13px] leading-relaxed text-justify text-slate-800"
                    />
                  )}
                </div>
              );
            }

            // 3. PARAGRAPH (Full KaTeX + Zero Backslashes + Click to Edit + Live Math Preview!)
            if (block.type === "paragraph") {
              const hasMathOrFormat = /[\$\\]/.test(block.text);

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
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-700 hover:bg-slate-100"
                        >
                          <Omega className="w-3 h-3" />
                          <span>Rumus</span>
                        </button>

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
                    <div className="space-y-2">
                      <AutoResizeTextarea
                        autoFocus
                        textareaRef={activeParaRef}
                        value={block.text}
                        onChange={(val) =>
                          updateBlock(block.id, (b) =>
                            b.type === "paragraph" ? { ...b, text: val } : b
                          )
                        }
                        placeholder="Ketik isi paragraf di sini..."
                        className="w-full resize-none rounded bg-white/80 p-1.5 text-[14px] leading-[1.7] text-slate-900 outline-none ring-1 ring-slate-200"
                      />
                      {hasMathOrFormat && (
                        <div className="rounded-md border border-emerald-200 bg-white px-3 py-2">
                          <div className="mb-1 font-sans text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                            Pratinjau Hasil Render
                          </div>
                          <RenderedLatexProse
                            text={block.text}
                            labelMap={labelMap}
                            onClickCite={makeCiteVerifier(
                              block.text,
                              block.lineNumber
                            )}
                            className="text-[14.5px] leading-[1.75] text-justify text-slate-900"
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <RenderedLatexProse
                      text={block.text}
                      labelMap={labelMap}
                      onClickCite={makeCiteVerifier(
                        block.text,
                        block.lineNumber
                      )}
                      className="text-[14.5px] leading-[1.75] text-justify text-slate-900"
                    />
                  )}
                </div>
              );
            }

            // 4. FIGURE — BOUNDING BOX ONLY (Clean dashed box + Rendered Caption!)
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
              const isEditingCap = editingCaptionBlockId === block.id;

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

                  {/* Academic Dashed Bounding Box */}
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

                  {/* Rendered Caption (click to edit, zero raw \) */}
                  <figcaption
                    onClick={(e) => {
                      e.stopPropagation();
                      setFocusedBlockId(block.id);
                      setEditingCaptionBlockId(block.id);
                    }}
                    className="mt-2.5 flex items-baseline justify-center gap-1.5 text-center text-[13px] text-slate-700 cursor-text"
                  >
                    <span className="font-bold shrink-0">
                      Gambar {autoNum || ""}:
                    </span>
                    {isEditingCap ? (
                      <input
                        type="text"
                        autoFocus
                        value={block.caption}
                        onBlur={() => setEditingCaptionBlockId(null)}
                        onChange={(e) =>
                          updateBlock(block.id, (b) =>
                            b.type === "figure"
                              ? { ...b, caption: e.target.value }
                              : b
                          )
                        }
                        placeholder="Tulis keterangan gambar di sini..."
                        className="min-w-[220px] max-w-lg flex-1 bg-white text-center outline-none rounded px-1.5 py-0.5 ring-1 ring-emerald-400"
                      />
                    ) : (
                      <RenderedLatexProse
                        text={block.caption || "Klik untuk menambahkan keterangan gambar..."}
                        labelMap={labelMap}
                        className="inline"
                      />
                    )}
                  </figcaption>
                </figure>
              );
            }

            // 5. BULLET / NUMBERED LIST (Each item renders full KaTeX & formatting, click to edit!)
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
                      className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 hover:bg-slate-200 opacity-0 group-hover:opacity-100 transition"
                    >
                      {block.ordered ? (
                        <>
                          <ListOrdered className="w-3 h-3" />
                          <span>Bernomor</span>
                        </>
                      ) : (
                        <>
                          <List className="w-3 h-3" />
                          <span>Butir</span>
                        </>
                      )}
                    </button>
                    <div className="opacity-0 group-hover:opacity-100 transition">
                      {renderBlockControls()}
                    </div>
                  </div>

                  <div className="space-y-2 pl-4">
                    {block.items.map((itemText, idx) => {
                      const itemKey = `${block.id}:${idx}`;
                      const isEditingThisItem = editingListItemKey === itemKey;
                      return (
                        <div
                          key={idx}
                          onClick={(e) => {
                            e.stopPropagation();
                            setFocusedBlockId(block.id);
                            setEditingListItemKey(itemKey);
                          }}
                          className="flex items-baseline gap-2.5"
                        >
                          <span className="text-[14px] font-semibold text-slate-700 select-none shrink-0 w-4 text-right">
                            {block.ordered ? `${idx + 1}.` : "•"}
                          </span>

                          {isEditingThisItem ? (
                            <AutoResizeTextarea
                              autoFocus
                              value={itemText}
                              onBlur={() => setEditingListItemKey(null)}
                              onChange={(val) =>
                                updateBlock(block.id, (b) => {
                                  if (b.type !== "list") return b;
                                  const nextItems = [...b.items];
                                  nextItems[idx] = val;
                                  return { ...b, items: nextItems };
                                })
                              }
                              className="flex-1 resize-none rounded bg-white px-1.5 py-0.5 text-[14px] leading-relaxed text-slate-900 outline-none ring-1 ring-emerald-400"
                            />
                          ) : (
                            <div className="flex-1 min-w-0 cursor-text">
                              <RenderedLatexProse
                                text={itemText}
                                labelMap={labelMap}
                                onClickCite={makeCiteVerifier(
                                  itemText,
                                  block.lineNumber
                                )}
                                className="text-[14.5px] leading-[1.7] text-justify text-slate-900"
                              />
                            </div>
                          )}

                          {block.items.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                updateBlock(block.id, (b) =>
                                  b.type === "list"
                                    ? {
                                        ...b,
                                        items: b.items.filter(
                                          (_, j) => j !== idx
                                        ),
                                      }
                                    : b
                                );
                              }}
                              className="p-0.5 text-slate-300 opacity-0 group-hover:opacity-100 hover:text-rose-500 font-sans transition"
                              title="Hapus butir"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {isFocused && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateBlock(block.id, (b) =>
                            b.type === "list"
                              ? { ...b, items: [...b.items, "Poin baru..."] }
                              : b
                          );
                        }}
                        className="mt-1 ml-6 inline-flex items-center gap-1 rounded px-2 py-0.5 font-sans text-[11px] font-medium text-emerald-700 hover:bg-emerald-50"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Tambah Poin</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            }

            // 6. EQUATION BLOCK (Real Publication-Grade KaTeX Render! Click to edit formula)
            if (block.type === "equation") {
              return (
                <div
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative my-3 rounded-lg px-4 py-2.5 transition ${
                    isFocused
                      ? "border border-emerald-400 bg-emerald-50/25"
                      : "border border-transparent hover:border-slate-200 hover:bg-slate-50/60 cursor-pointer"
                  }`}
                >
                  {/* Real KaTeX Rendered Display Equation (Identical to PDF!) */}
                  <div className="flex items-center justify-between gap-4">
                    <span className="w-10 shrink-0" />
                    <KatexMath
                      formula={block.formula}
                      displayMode={true}
                      className="flex-1 text-center"
                    />
                    <span className="w-10 shrink-0 text-right text-sm text-slate-600 select-none">
                      {autoNum || ""}
                    </span>
                  </div>

                  {/* Clean Formula Editor Drawer ONLY when clicked/focused */}
                  {isFocused && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-3 rounded-lg border border-slate-200 bg-white p-2.5 font-sans space-y-2 shadow-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-[10.5px] font-semibold text-emerald-700">
                          Edit Rumus Matematika (pratinjau langsung di atas)
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {(
                            [
                              ["\\frac{a}{b}", "a/b"],
                              ["\\sum_{i=1}^{n}", "Σ"],
                              ["\\sqrt{x}", "√x"],
                              ["x^{2}", "x²"],
                              ["x_{ij}", "xᵢⱼ"],
                              ["\\log(1 + x)", "log"],
                              ["\\dots", "…"],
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
                                    ? {
                                        ...b,
                                        formula: `${b.formula} ${sym}`.trim(),
                                      }
                                    : b
                                )
                              }
                              className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-emerald-50 hover:border-emerald-300"
                            >
                              {lbl}
                            </button>
                          ))}
                          {renderBlockControls()}
                        </div>
                      </div>

                      <AutoResizeTextarea
                        autoFocus
                        value={block.formula}
                        onChange={(val) =>
                          updateBlock(block.id, (b) =>
                            b.type === "equation" ? { ...b, formula: val } : b
                          )
                        }
                        className="w-full resize-none rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-emerald-500"
                      />
                    </div>
                  )}
                </div>
              );
            }

            // 7. ACADEMIC CALLOUTS (Theorem, Lemma, Definition, Proof, Quote, Center)
            if (block.type === "callout") {
              const isCentered = block.envName === "center";
              return (
                <div
                  key={block.id}
                  onClick={() => setFocusedBlockId(block.id)}
                  className={`group relative my-3 rounded-lg px-4 py-2.5 transition ${
                    isCentered
                      ? "text-center"
                      : "border-l-4 border-slate-300 bg-slate-50/70"
                  } ${
                    isFocused
                      ? "ring-1 ring-emerald-400 bg-emerald-50/25"
                      : "hover:bg-slate-50 cursor-text"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    {block.title ? (
                      <span className="text-[13.5px] font-bold text-slate-900">
                        {block.title}.
                      </span>
                    ) : (
                      <span />
                    )}
                    <div className="opacity-0 group-hover:opacity-100 transition">
                      {renderBlockControls()}
                    </div>
                  </div>

                  {isFocused ? (
                    <AutoResizeTextarea
                      autoFocus
                      value={block.text}
                      onChange={(val) =>
                        updateBlock(block.id, (b) =>
                          b.type === "callout" ? { ...b, text: val } : b
                        )
                      }
                      className="w-full resize-none bg-transparent text-[14px] leading-relaxed text-slate-900 outline-none"
                    />
                  ) : (
                    <RenderedLatexProse
                      text={block.text}
                      labelMap={labelMap}
                      onClickCite={makeCiteVerifier(
                        block.text,
                        block.lineNumber
                      )}
                      className={`text-[14px] leading-relaxed text-slate-900 ${
                        block.envName === "theorem" ||
                        block.envName === "lemma" ||
                        block.envName === "proposition"
                          ? "italic"
                          : ""
                      }`}
                    />
                  )}
                </div>
              );
            }

            // 8. ACADEMIC TABLE (Rendered Caption + Rendered Cells with KaTeX & Zero Raw \)
            if (block.type === "table") {
              const rows = parseTablePreviewRows(block.rawLatex);
              const isEditingRaw = editingTableRawId === block.id;
              const isEditingCap = editingCaptionBlockId === block.id;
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
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedBlockId(block.id);
                        setEditingCaptionBlockId(block.id);
                      }}
                      className="flex items-baseline gap-1.5 flex-1 min-w-0 cursor-text text-[13px] text-slate-800"
                    >
                      <span className="font-bold shrink-0">
                        Tabel {autoNum || ""}:
                      </span>
                      {isEditingCap ? (
                        <input
                          type="text"
                          autoFocus
                          value={block.caption}
                          onBlur={() => setEditingCaptionBlockId(null)}
                          onChange={(e) =>
                            updateBlock(block.id, (b) =>
                              b.type === "table"
                                ? { ...b, caption: e.target.value }
                                : b
                            )
                          }
                          placeholder="Judul tabel..."
                          className="flex-1 min-w-0 bg-white text-[13px] text-slate-800 outline-none rounded px-1.5 py-0.5 ring-1 ring-emerald-400"
                        />
                      ) : (
                        <RenderedLatexProse
                          text={block.caption || "Judul tabel..."}
                          labelMap={labelMap}
                          className="inline"
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0 font-sans">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingTableRawId((p) =>
                            p === block.id ? null : block.id
                          );
                        }}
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
                      <table className="w-full border-collapse text-[12.5px] border-y-2 border-slate-800">
                        <tbody>
                          {rows.map((cells, rIdx) => (
                            <tr
                              key={rIdx}
                              className={
                                rIdx === 0
                                  ? "border-b border-slate-500 font-bold bg-slate-50"
                                  : "border-b border-slate-100"
                              }
                            >
                              {cells.map((c, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-2.5 py-1.5 text-slate-900"
                                >
                                  <RenderedLatexProse
                                    text={c}
                                    labelMap={labelMap}
                                  />
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 py-4 text-center font-sans text-xs text-slate-500">
                      Bounding Box Tabel (klik <strong>Edit Isi Tabel</strong>{" "}
                      untuk mengubah baris/kolom)
                    </div>
                  )}
                </div>
              );
            }

            // 9. CLEAN ACADEMIC STRUCTURAL MARKERS (Zero raw backslashes!)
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

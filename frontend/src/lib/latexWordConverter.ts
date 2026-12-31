"use client";

import {
  buildLabelNumberMap,
  renderKatexToHtml,
} from "@/lib/latexVisualRenderer";

export interface WordDocMeta {
  hasDocumentEnv: boolean;
  preamble: string;
  postamble: string;
  hasTitleMacro: boolean;
  hasMaketitle: boolean;
  origTitle: string;
  origAuthor: string;
  origDate: string;
}

export interface FigureProps {
  imagePath: string;
  width: string;
  caption: string;
  label: string;
  placement: string;
}

// ============================================================================
// Encoding & Escaping Utilities
// ============================================================================

export function encodeAttr(val: string): string {
  return encodeURIComponent(val);
}

export function decodeAttr(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapePlainTextToLatex(text: string): string {
  return text
    .replace(/\u00A0/g, " ")
    .replace(/\u2009/g, " ")
    .replace(/\u2014/g, "---")
    .replace(/\u2013/g, "--")
    .replace(/\u201C/g, "``")
    .replace(/\u201D/g, "''")
    .replace(/\u2026/g, "\\ldots{}")
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([%&#_])/g, "\\$1");
}

function readBalancedGroup(
  str: string,
  startIndex: number
): { content: string; endIndex: number } | null {
  if (str[startIndex] !== "{") return null;
  let depth = 1;
  let i = startIndex + 1;
  while (i < str.length && depth > 0) {
    if (str[i] === "\\" && i + 1 < str.length) {
      i += 2;
      continue;
    }
    if (str[i] === "{") depth++;
    else if (str[i] === "}") depth--;
    if (depth > 0) i++;
  }
  if (depth !== 0) return null;
  return { content: str.slice(startIndex + 1, i), endIndex: i + 1 };
}

function readOptionalBrackets(
  str: string,
  startIndex: number
): { content: string; endIndex: number } | null {
  if (str[startIndex] !== "[") return null;
  let depth = 1;
  let i = startIndex + 1;
  while (i < str.length && depth > 0) {
    if (str[i] === "[") depth++;
    else if (str[i] === "]") depth--;
    if (depth > 0) i++;
  }
  if (depth !== 0) return null;
  return { content: str.slice(startIndex + 1, i), endIndex: i + 1 };
}

function extractBalancedCommandArg(src: string, cmdName: string): string {
  const re = new RegExp(`\\\\${cmdName}\\s*\\{`, "m");
  const m = re.exec(src);
  if (!m) return "";
  const grp = readBalancedGroup(src, m.index + m[0].length - 1);
  return grp ? grp.content.trim() : "";
}

function replaceBalancedCommandArg(
  src: string,
  cmdName: string,
  newValue: string
): string {
  const re = new RegExp(`\\\\${cmdName}\\s*\\{`, "m");
  const m = re.exec(src);
  if (!m) return src;
  const grp = readBalancedGroup(src, m.index + m[0].length - 1);
  if (!grp) return src;
  return src.slice(0, m.index + m[0].length) + newValue + src.slice(grp.endIndex - 1);
}

function cleanTypography(text: string): string {
  return text
    .replace(/~/g, "\u00A0")
    .replace(/---/g, "\u2014")
    .replace(/--/g, "\u2013")
    .replace(/``/g, "\u201C")
    .replace(/''/g, "\u201D")
    .replace(/`/g, "\u2018");
}

function formatTodayId(): string {
  try {
    return new Date().toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

const INVISIBLE_NO_ARG = new Set([
  "centering",
  "noindent",
  "indent",
  "smallskip",
  "medskip",
  "bigskip",
  "hfill",
  "vfill",
  "clearpage",
  "newpage",
  "pagebreak",
  "linebreak",
  "displaystyle",
  "textstyle",
  "tiny",
  "scriptsize",
  "footnotesize",
  "small",
  "normalsize",
  "large",
  "Large",
  "LARGE",
  "huge",
  "Huge",
  "bfseries",
  "itshape",
  "rmfamily",
  "sffamily",
  "ttfamily",
  "mdseries",
  "upshape",
  "scshape",
  "slshape",
  "normalfont",
  "raggedright",
  "raggedleft",
  "protect",
  "relax",
  "nonumber",
  "notag",
  "toprule",
  "midrule",
  "bottomrule",
  "hline",
]);

const SILENT_SINGLE_ARG = new Set([
  "label",
  "vspace",
  "hspace",
  "phantom",
  "hphantom",
  "vphantom",
  "bibliographystyle",
  "thispagestyle",
  "pagestyle",
  "setcounter",
  "addtocounter",
]);

// ============================================================================
// Reusable Visual Pill / Widget HTML Builders
// ============================================================================

export function buildInlineMathHtml(formula: string): string {
  const rendered = renderKatexToHtml(formula, false);
  return `<span class="word-math-inline" contenteditable="false" data-latex-math="${encodeAttr(
    formula
  )}" title="Klik untuk mengedit rumus">${rendered}</span>`;
}

export function buildBlockMathHtml(
  formula: string,
  envName: string,
  label: string,
  eqNumber?: string
): string {
  const rendered = renderKatexToHtml(formula, true);
  const numTag = eqNumber
    ? `<span class="word-math-num">(${escapeHtml(eqNumber)})</span>`
    : "";
  return `<div class="word-math-block" contenteditable="false" data-latex-env="${escapeHtml(
    envName
  )}" data-latex-label="${encodeAttr(label)}" data-latex-math="${encodeAttr(
    formula
  )}" title="Klik untuk mengedit persamaan">${rendered}${numTag}</div>`;
}

export function buildCitePillHtml(
  cmd: string,
  keys: string[],
  optArg = ""
): string {
  const joinedKeys = keys.join(",");
  const label = `[${keys.join(", ")}${optArg ? `, ${optArg}` : ""}]`;
  return `<span class="word-cite-pill" contenteditable="false" data-latex-cite-cmd="${escapeHtml(
    cmd
  )}" data-latex-cite-keys="${encodeAttr(
    joinedKeys
  )}" data-latex-cite-opt="${encodeAttr(
    optArg
  )}" title="Klik untuk AI Cek Sitasi di PDF Sumber">${escapeHtml(label)}</span>`;
}

export function buildFigureBoxHtml(
  props: FigureProps,
  figNumber?: number
): string {
  const cleanCaption = props.caption.trim()
    ? inlineLatexToHtml(props.caption, new Map())
    : `<span class="word-muted-placeholder">Klik untuk menambah keterangan gambar</span>`;
  const figTag = figNumber ? `Gambar ${figNumber}` : "Gambar";
  return `<figure class="word-figure-box" contenteditable="false" data-latex-figure="${encodeAttr(
    JSON.stringify(props)
  )}" title="Klik untuk mengubah gambar, ukuran, atau keterangan"><div class="word-figure-frame"><div class="word-figure-badge">Bounding Box • ${escapeHtml(
    props.width || "0.8\\textwidth"
  )}</div><div class="word-figure-filename">${escapeHtml(
    props.imagePath || "gambar.png"
  )}</div></div><figcaption class="word-figure-caption"><strong>${figTag}:</strong> ${cleanCaption}</figcaption></figure>`;
}

function parseTablePreviewRows(rawLatex: string): string[][] {
  const tabM =
    /\\begin\{tabular\*?\}(?:\{[^}]*\})?\{[^}]*\}([\s\S]*?)\\end\{tabular\*?\}/.exec(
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
    .slice(0, 14);
}

export function buildTableBoxHtml(
  rawLatex: string,
  caption: string,
  tabNumber: number,
  labelMap: Map<string, string>
): string {
  const rows = parseTablePreviewRows(rawLatex);
  const captionHtml = caption
    ? inlineLatexToHtml(caption, labelMap)
    : "Tabel Data";

  let tableBody = "";
  if (rows.length > 0) {
    const [head, ...rest] = rows;
    const headCols = head
      .map((c) => `<th>${inlineLatexToHtml(c, labelMap)}</th>`)
      .join("");
    const bodyRows = rest
      .map(
        (r) =>
          `<tr>${r
            .map((c) => `<td>${inlineLatexToHtml(c, labelMap)}</td>`)
            .join("")}</tr>`
      )
      .join("");
    tableBody = `<table class="word-table-preview"><thead><tr>${headCols}</tr></thead><tbody>${bodyRows}</tbody></table>`;
  } else {
    tableBody = `<div class="word-table-empty">Tabel LaTeX (klik untuk mengedit isi tabel)</div>`;
  }

  return `<div class="word-table-box" contenteditable="false" data-latex-table-raw="${encodeAttr(
    rawLatex
  )}" data-latex-table-caption="${encodeAttr(
    caption
  )}" title="Klik untuk mengedit tabel"><div class="word-table-caption"><strong>Tabel ${tabNumber}:</strong> ${captionHtml}</div>${tableBody}</div>`;
}

// ============================================================================
// Inline LaTeX -> Clean Word HTML (ZERO raw backslashes!)
// ============================================================================

export function inlineLatexToHtml(
  input: string,
  labelMap: Map<string, string>
): string {
  let out = "";
  let textBuf = "";
  let i = 0;

  const flushText = () => {
    if (textBuf) {
      out += escapeHtml(cleanTypography(textBuf));
      textBuf = "";
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // 1. Math: $ ... $ or $$ ... $$
    if (ch === "$" && input[i - 1] !== "\\") {
      if (input[i + 1] === "$") {
        const end = input.indexOf("$$", i + 2);
        if (end > i + 2) {
          flushText();
          out += buildInlineMathHtml(input.slice(i + 2, end));
          i = end + 2;
          continue;
        }
      } else {
        let end = i + 1;
        while (end < input.length) {
          if (input[end] === "$" && input[end - 1] !== "\\") break;
          end++;
        }
        if (end < input.length && end > i + 1) {
          flushText();
          out += buildInlineMathHtml(input.slice(i + 1, end));
          i = end + 1;
          continue;
        }
      }
    }

    // 2. LaTeX commands `\`
    if (ch === "\\") {
      const next = input[i + 1];
      if (!next) {
        i++;
        continue;
      }

      if (next === "\\") {
        flushText();
        let j = i + 2;
        if (input[j] === "*") j++;
        const opt = readOptionalBrackets(input, j);
        if (opt) j = opt.endIndex;
        out += "<br>";
        i = j;
        continue;
      }

      if (next === "(") {
        const end = input.indexOf("\\)", i + 2);
        if (end > i + 2) {
          flushText();
          out += buildInlineMathHtml(input.slice(i + 2, end));
          i = end + 2;
          continue;
        }
      }

      if (next === "[") {
        const end = input.indexOf("\\]", i + 2);
        if (end > i + 2) {
          flushText();
          out += buildInlineMathHtml(input.slice(i + 2, end));
          i = end + 2;
          continue;
        }
      }

      if (!/[a-zA-Z]/.test(next)) {
        if ("%&_${}#".includes(next)) textBuf += next;
        else if (",;: ".includes(next)) textBuf += "\u2009";
        else if (next !== "-" && next !== "!") textBuf += next;
        i += 2;
        continue;
      }

      let j = i + 1;
      while (j < input.length && /[a-zA-Z]/.test(input[j])) j++;
      const cmd = input.slice(i + 1, j);
      if (input[j] === "*") j++;

      let argCursor = j;
      while (argCursor < input.length && input[argCursor] === " ") argCursor++;

      if (cmd === "today") {
        textBuf += formatTodayId();
        i = j;
        continue;
      }
      if (cmd === "LaTeX") {
        textBuf += "LaTeX";
        i = j;
        continue;
      }
      if (cmd === "TeX") {
        textBuf += "TeX";
        i = j;
        continue;
      }
      if (cmd === "quad" || cmd === "qquad") {
        textBuf += "\u2003";
        i = j;
        continue;
      }
      if (cmd === "ldots" || cmd === "dots") {
        textBuf += "\u2026";
        i = j;
        continue;
      }
      if (cmd === "textendash") {
        textBuf += "\u2013";
        i = j;
        continue;
      }
      if (cmd === "textemdash") {
        textBuf += "\u2014";
        i = j;
        continue;
      }
      if (cmd === "textbackslash") {
        textBuf += "\\";
        i = j;
        continue;
      }

      if (INVISIBLE_NO_ARG.has(cmd)) {
        i = j;
        continue;
      }

      let optArg = "";
      const opt1 = readOptionalBrackets(input, argCursor);
      if (opt1) {
        optArg = opt1.content;
        argCursor = opt1.endIndex;
        const opt2 = readOptionalBrackets(input, argCursor);
        if (opt2) argCursor = opt2.endIndex;
      }

      if (SILENT_SINGLE_ARG.has(cmd)) {
        const grp = readBalancedGroup(input, argCursor);
        if (cmd === "label" && grp) {
          flushText();
          out += `<span class="word-hidden-raw" contenteditable="false" data-latex-raw-hidden="${encodeAttr(
            `\\label{${grp.content}}`
          )}"></span>`;
        }
        i = grp ? grp.endIndex : j;
        continue;
      }

      if (
        /^(?:cite|citep|citet|citealp|citealt|parencite|textcite|autocite|citeauthor|citeyear)$/.test(
          cmd
        )
      ) {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          const keys = grp.content
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          out += buildCitePillHtml(cmd, keys, optArg);
          i = grp.endIndex;
          continue;
        }
      }

      if (/^(?:eqref|ref|autoref|cref|Cref|pageref)$/.test(cmd)) {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          const lbl = grp.content.trim();
          const resolved = labelMap.get(lbl);
          const display =
            cmd === "eqref"
              ? `(${resolved ?? "?"})`
              : resolved ?? lbl.replace(/^[a-z]+:/i, "");
          out += `<span class="word-ref-pill" contenteditable="false" data-latex-ref-cmd="${escapeHtml(
            cmd
          )}" data-latex-ref-label="${encodeAttr(
            lbl
          )}" title="Referensi silang: ${escapeHtml(lbl)}">${escapeHtml(
            display
          )}</span>`;
          i = grp.endIndex;
          continue;
        }
      }

      if (cmd === "href") {
        const g1 = readBalancedGroup(input, argCursor);
        const g2 = g1 ? readBalancedGroup(input, g1.endIndex) : null;
        if (g1 && g2) {
          flushText();
          out += `<a class="word-link" data-latex-href="${encodeAttr(
            g1.content
          )}" title="${escapeHtml(g1.content)}">${inlineLatexToHtml(
            g2.content,
            labelMap
          )}</a>`;
          i = g2.endIndex;
          continue;
        }
      }

      if (cmd === "url") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          out += `<span class="word-url" contenteditable="false" data-latex-url="${encodeAttr(
            grp.content
          )}">${escapeHtml(grp.content)}</span>`;
          i = grp.endIndex;
          continue;
        }
      }

      if (cmd === "footnote") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          out += `<span class="word-footnote" contenteditable="false" data-latex-footnote="${encodeAttr(
            grp.content
          )}" title="Catatan kaki: ${escapeHtml(grp.content)}">†</span>`;
          i = grp.endIndex;
          continue;
        }
      }

      if (cmd === "textcolor") {
        const g1 = readBalancedGroup(input, argCursor);
        const g2 = g1 ? readBalancedGroup(input, g1.endIndex) : null;
        if (g1 && g2) {
          flushText();
          out += inlineLatexToHtml(g2.content, labelMap);
          i = g2.endIndex;
          continue;
        }
      }

      if (cmd === "textbf" || cmd === "mathbf") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          out += `<strong>${inlineLatexToHtml(grp.content, labelMap)}</strong>`;
          i = grp.endIndex;
          continue;
        }
      }

      if (cmd === "textit" || cmd === "emph" || cmd === "textsl") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          out += `<em>${inlineLatexToHtml(grp.content, labelMap)}</em>`;
          i = grp.endIndex;
          continue;
        }
      }

      if (cmd === "underline") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          out += `<u>${inlineLatexToHtml(grp.content, labelMap)}</u>`;
          i = grp.endIndex;
          continue;
        }
      }

      if (cmd === "texttt" || cmd === "verb") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          out += `<code>${inlineLatexToHtml(grp.content, labelMap)}</code>`;
          i = grp.endIndex;
          continue;
        }
      }

      if (cmd === "textsuperscript") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          out += `<sup>${inlineLatexToHtml(grp.content, labelMap)}</sup>`;
          i = grp.endIndex;
          continue;
        }
      }

      if (cmd === "textsubscript") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          out += `<sub>${inlineLatexToHtml(grp.content, labelMap)}</sub>`;
          i = grp.endIndex;
          continue;
        }
      }

      // Generic fallback: unwrap `{...}` argument cleanly so NO raw `\cmd` leaks
      const genericGrp = readBalancedGroup(input, argCursor);
      if (genericGrp) {
        flushText();
        out += inlineLatexToHtml(genericGrp.content, labelMap);
        i = genericGrp.endIndex;
        continue;
      }

      i = argCursor;
      continue;
    }

    // Stray braces `{...}` -> unwrap cleanly
    if (ch === "{" || ch === "}") {
      i++;
      continue;
    }

    // Inline comment `% ...` to end of line
    if (ch === "%" && input[i - 1] !== "\\") {
      const nl = input.indexOf("\n", i);
      i = nl >= 0 ? nl + 1 : input.length;
      continue;
    }

    textBuf += ch;
    i++;
  }

  flushText();
  return out;
}

// ============================================================================
// Full LaTeX Document -> Continuous Microsoft Word HTML
// ============================================================================

function summarizeStructuralRaw(trimmed: string): string {
  if (/^\\(?:newpage|clearpage|pagebreak)\b/.test(trimmed))
    return "Pemisah Halaman (Page Break)";
  if (/^\\tableofcontents\b/.test(trimmed)) return "Daftar Isi Otomatis";
  if (/^\\listoffigures\b/.test(trimmed)) return "Daftar Gambar Otomatis";
  if (/^\\listoftables\b/.test(trimmed)) return "Daftar Tabel Otomatis";
  if (/^\\(?:bibliography|printbibliography)\b/.test(trimmed)) {
    const m = /\\bibliography\{([^}]+)\}/.exec(trimmed);
    return m ? `Daftar Pustaka (${m[1]}.bib)` : "Daftar Pustaka Otomatis";
  }
  if (/\\lstinputlisting/.test(trimmed)) {
    const m = /\\lstinputlisting(?:\[[^\]]*\])?\{([^}]+)\}/.exec(trimmed);
    return m ? `Lampiran Kode Sumber: ${m[1]}` : "Lampiran Kode Sumber";
  }
  if (/^\\(?:input|include)\{/.test(trimmed)) {
    const m = /\\(?:input|include)\{([^}]+)\}/.exec(trimmed);
    return m ? `Sisipan Sub-dokumen: ${m[1]}` : "Sisipan Sub-dokumen";
  }
  if (/^\\appendix\b/.test(trimmed)) return "Lampiran (Appendix)";
  return "";
}

export function latexToWordHtml(source: string): {
  html: string;
  meta: WordDocMeta;
} {
  const labelMap = buildLabelNumberMap(source);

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

  const headerScope = hasDocumentEnv ? preamble : source;
  const origTitle = extractBalancedCommandArg(headerScope, "title");
  const origAuthor = extractBalancedCommandArg(headerScope, "author");
  const origDate = extractBalancedCommandArg(headerScope, "date");
  const hasTitleMacro = /\\title\s*\{/.test(headerScope);
  const hasMaketitle = /\\maketitle\b/.test(bodyRaw);

  const meta: WordDocMeta = {
    hasDocumentEnv,
    preamble,
    postamble,
    hasTitleMacro,
    hasMaketitle,
    origTitle,
    origAuthor,
    origDate,
  };

  const htmlParts: string[] = [];

  // Title header block directly editable like a MS Word title page
  if (hasTitleMacro || hasMaketitle) {
    htmlParts.push(
      `<h1 class="word-title" data-latex-role="title">${
        origTitle ? inlineLatexToHtml(origTitle, labelMap) : "Judul Dokumen"
      }</h1>`
    );
    if (origAuthor || /\\author\s*\{/.test(headerScope)) {
      htmlParts.push(
        `<p class="word-author" data-latex-role="author">${inlineLatexToHtml(
          origAuthor,
          labelMap
        )}</p>`
      );
    }
    if (origDate || /\\date\s*\{/.test(headerScope)) {
      htmlParts.push(
        `<p class="word-date" data-latex-role="date">${inlineLatexToHtml(
          origDate,
          labelMap
        )}</p>`
      );
    }
  }

  const lines = bodyRaw.split(/\r?\n/);
  let paraLines: string[] = [];
  let figCount = 0;
  let tabCount = 0;
  let eqCount = 0;

  const flushParagraph = () => {
    const joined = paraLines.join(" ").replace(/\s+/g, " ").trim();
    if (joined) {
      htmlParts.push(`<p>${inlineLatexToHtml(joined, labelMap)}</p>`);
    }
    paraLines = [];
  };

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushParagraph();
      i++;
      continue;
    }

    // Preserve comment lines invisibly so they never clutter the Word view
    if (trimmed.startsWith("%")) {
      flushParagraph();
      const commentLines = [rawLine];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith("%")) {
        i++;
        commentLines.push(lines[i]);
      }
      htmlParts.push(
        `<span class="word-hidden-raw" contenteditable="false" data-latex-raw-hidden="${encodeAttr(
          commentLines.join("\n")
        )}"></span>`
      );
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
      const tag = level === 1 ? "h2" : level === 2 ? "h3" : "h4";
      const starred = headMatch[2] === "*" ? "1" : "0";
      htmlParts.push(
        `<${tag} data-latex-heading="${level}" data-starred="${starred}">${inlineLatexToHtml(
          headMatch[3].trim(),
          labelMap
        )}</${tag}>`
      );
      i++;
      continue;
    }

    // Environments
    const envMatch =
      /^\\begin\{(abstract|figure\*?|table\*?|itemize|enumerate|equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?|theorem|lemma|proposition|corollary|definition|remark|proof|quote|quotation|center)\}/.exec(
        trimmed
      );
    if (envMatch) {
      flushParagraph();
      const envName = envMatch[1];
      const endTag = `\\end{${envName}}`;
      const envLines = [rawLine];
      let depth = rawLine.includes(endTag) ? 0 : 1;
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
        const absParas = inner
          .split(/\n\s*\n/)
          .map((p) => p.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .map((p) => `<p>${inlineLatexToHtml(p, labelMap)}</p>`)
          .join("");
        htmlParts.push(
          `<div class="word-abstract" data-latex-env="abstract">${
            absParas || "<p></p>"
          }</div>`
        );
      } else if (envName.startsWith("figure")) {
        figCount++;
        const placementM = /\\begin\{figure\*?\}\[([^\]]*)\]/.exec(fullEnv);
        const imgM =
          /\\includegraphics(?:\[([^\]]*)\])?\{([^}]+)\}/.exec(fullEnv);
        const widthM = imgM?.[1] ? /width\s*=\s*([^,\]]+)/.exec(imgM[1]) : null;
        const caption = extractBalancedCommandArg(fullEnv, "caption");
        const label = extractBalancedCommandArg(fullEnv, "label");
        htmlParts.push(
          buildFigureBoxHtml(
            {
              imagePath: imgM?.[2]?.trim() || "gambar.png",
              width: widthM?.[1]?.trim() || "0.8\\textwidth",
              caption,
              label,
              placement: placementM?.[1]?.trim() || "htbp",
            },
            figCount
          )
        );
      } else if (envName.startsWith("table")) {
        tabCount++;
        const caption = extractBalancedCommandArg(fullEnv, "caption");
        htmlParts.push(buildTableBoxHtml(fullEnv, caption, tabCount, labelMap));
      } else if (envName === "itemize" || envName === "enumerate") {
        const tag = envName === "enumerate" ? "ol" : "ul";
        const items = inner
          .split(/(?:^|\n)\s*\\item(?:\[[^\]]*\])?\s+/)
          .map((s) => s.replace(/\s+/g, " ").trim())
          .filter(Boolean);
        const liHtml = (items.length > 0 ? items : [""])
          .map((it) => `<li>${inlineLatexToHtml(it, labelMap)}</li>`)
          .join("");
        htmlParts.push(`<${tag}>${liHtml}</${tag}>`);
      } else if (
        /^(?:equation|align|gather|multline|eqnarray)\*?$/.test(envName)
      ) {
        const numbered = !envName.endsWith("*");
        if (numbered) eqCount++;
        const label = extractBalancedCommandArg(inner, "label");
        const formula = inner.replace(/\\label\{[^}]*\}/g, "").trim();
        htmlParts.push(
          buildBlockMathHtml(
            formula,
            envName,
            label,
            numbered ? String(eqCount) : undefined
          )
        );
      } else {
        const innerParas = inner
          .split(/\n\s*\n/)
          .map((p) => p.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .map((p) => `<p>${inlineLatexToHtml(p, labelMap)}</p>`)
          .join("");
        htmlParts.push(
          `<blockquote class="word-callout" data-latex-env="${escapeHtml(
            envName
          )}">${innerParas || "<p></p>"}</blockquote>`
        );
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
      htmlParts.push(buildBlockMathHtml(formula, isDollar ? "$$" : "\\[", ""));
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
      const summary = summarizeStructuralRaw(trimmed);
      if (summary) {
        htmlParts.push(
          `<div class="word-divider" contenteditable="false" data-latex-raw="${encodeAttr(
            rawLine
          )}"><span>${escapeHtml(summary)}</span></div>`
        );
      } else {
        htmlParts.push(
          `<span class="word-hidden-raw" contenteditable="false" data-latex-raw-hidden="${encodeAttr(
            rawLine
          )}"></span>`
        );
      }
      i++;
      continue;
    }

    paraLines.push(rawLine);
    i++;
  }

  flushParagraph();

  if (htmlParts.length === 0) {
    htmlParts.push("<p><br></p>");
  }

  return { html: htmlParts.join(""), meta };
}

// ============================================================================
// Continuous Word HTML DOM -> Lossless LaTeX Serializer
// ============================================================================

function serializeInlineNodes(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapePlainTextToLatex(node.textContent ?? "");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  // Hidden preserved raw directives (comments, \label, etc.)
  if (el.dataset.latexRawHidden !== undefined) {
    return decodeAttr(el.dataset.latexRawHidden);
  }
  // Inline KaTeX math pill
  if (el.dataset.latexMath !== undefined && !el.dataset.latexEnv) {
    return `$${decodeAttr(el.dataset.latexMath)}$`;
  }
  // Citation pill
  if (el.dataset.latexCiteKeys !== undefined) {
    const cmd = el.dataset.latexCiteCmd || "cite";
    const keys = decodeAttr(el.dataset.latexCiteKeys);
    const opt = decodeAttr(el.dataset.latexCiteOpt);
    return opt ? `\\${cmd}[${opt}]{${keys}}` : `\\${cmd}{${keys}}`;
  }
  // Cross-reference pill
  if (el.dataset.latexRefLabel !== undefined) {
    const cmd = el.dataset.latexRefCmd || "ref";
    const lbl = decodeAttr(el.dataset.latexRefLabel);
    return `\\${cmd}{${lbl}}`;
  }
  // URL / Footnote pills
  if (el.dataset.latexUrl !== undefined) {
    return `\\url{${decodeAttr(el.dataset.latexUrl)}}`;
  }
  if (el.dataset.latexFootnote !== undefined) {
    return `\\footnote{${decodeAttr(el.dataset.latexFootnote)}}`;
  }

  if (tag === "br") return " \\\\ ";

  const inner = Array.from(el.childNodes).map(serializeInlineNodes).join("");

  if (el.dataset.latexHref !== undefined) {
    return `\\href{${decodeAttr(el.dataset.latexHref)}}{${inner}}`;
  }
  if (tag === "strong" || tag === "b") {
    return inner.trim() ? `\\textbf{${inner}}` : inner;
  }
  if (tag === "em" || tag === "i") {
    return inner.trim() ? `\\textit{${inner}}` : inner;
  }
  if (tag === "u") {
    return inner.trim() ? `\\underline{${inner}}` : inner;
  }
  if (tag === "code") {
    return inner.trim() ? `\\texttt{${inner}}` : inner;
  }
  if (tag === "sup") {
    return inner.trim() ? `\\textsuperscript{${inner}}` : inner;
  }
  if (tag === "sub") {
    return inner.trim() ? `\\textsubscript{${inner}}` : inner;
  }

  return inner;
}

function cleanSerializedInline(s: string): string {
  return s
    .replace(/\s+\\\\\s*$/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

export function wordHtmlToLatex(
  rootEl: HTMLElement,
  meta: WordDocMeta
): string {
  let updatedTitle = meta.origTitle;
  let updatedAuthor = meta.origAuthor;
  let updatedDate = meta.origDate;

  const blocks: string[] = [];
  if (meta.hasDocumentEnv && meta.hasMaketitle) {
    blocks.push("\\maketitle");
  }

  const walkTopLevel = (parent: HTMLElement) => {
    let inlineAcc = "";
    const flushInlineAcc = () => {
      const cleaned = cleanSerializedInline(inlineAcc);
      if (cleaned) blocks.push(cleaned);
      inlineAcc = "";
    };

    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const txt = child.textContent ?? "";
        if (txt.trim()) inlineAcc += escapePlainTextToLatex(txt);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;

      const el = child as HTMLElement;
      const tag = el.tagName.toLowerCase();

      // Hidden preserved raw directives
      if (el.dataset.latexRawHidden !== undefined) {
        flushInlineAcc();
        blocks.push(decodeAttr(el.dataset.latexRawHidden));
        continue;
      }

      // Visible structural divider (\newpage, \bibliography, etc.)
      if (el.dataset.latexRaw !== undefined) {
        flushInlineAcc();
        blocks.push(decodeAttr(el.dataset.latexRaw));
        continue;
      }

      // Title / Author / Date header roles
      if (el.dataset.latexRole === "title") {
        flushInlineAcc();
        updatedTitle = cleanSerializedInline(
          Array.from(el.childNodes).map(serializeInlineNodes).join("")
        );
        continue;
      }
      if (el.dataset.latexRole === "author") {
        flushInlineAcc();
        updatedAuthor = cleanSerializedInline(
          Array.from(el.childNodes).map(serializeInlineNodes).join("")
        );
        continue;
      }
      if (el.dataset.latexRole === "date") {
        flushInlineAcc();
        const rawDateText = cleanSerializedInline(
          Array.from(el.childNodes).map(serializeInlineNodes).join("")
        );
        // Preserve \today if user didn't change the auto-rendered date string
        if (
          meta.origDate === "\\today" &&
          rawDateText === formatTodayId()
        ) {
          updatedDate = "\\today";
        } else {
          updatedDate = rawDateText;
        }
        continue;
      }

      // Figure bounding box
      if (el.dataset.latexFigure !== undefined) {
        flushInlineAcc();
        try {
          const f = JSON.parse(decodeAttr(el.dataset.latexFigure)) as FigureProps;
          const lines = [
            `\\begin{figure}[${f.placement || "htbp"}]`,
            `  \\centering`,
            `  \\includegraphics[width=${f.width || "0.8\\textwidth"}]{${
              f.imagePath || "gambar.png"
            }}`,
          ];
          if (f.caption?.trim()) lines.push(`  \\caption{${f.caption.trim()}}`);
          if (f.label?.trim()) lines.push(`  \\label{${f.label.trim()}}`);
          lines.push(`\\end{figure}`);
          blocks.push(lines.join("\n"));
        } catch {
          // Ignore malformed figure JSON
        }
        continue;
      }

      // Table box
      if (el.dataset.latexTableRaw !== undefined) {
        flushInlineAcc();
        let raw = decodeAttr(el.dataset.latexTableRaw);
        const cap = decodeAttr(el.dataset.latexTableCaption);
        if (cap && /\\caption\s*\{/.test(raw)) {
          raw = replaceBalancedCommandArg(raw, "caption", cap);
        }
        blocks.push(raw);
        continue;
      }

      // Block math equation
      if (el.dataset.latexEnv && el.dataset.latexMath !== undefined) {
        flushInlineAcc();
        const env = el.dataset.latexEnv;
        const formula = decodeAttr(el.dataset.latexMath);
        const label = decodeAttr(el.dataset.latexLabel);
        if (env === "\\[") {
          blocks.push(`\\[\n  ${formula}\n\\]`);
        } else if (env === "$$") {
          blocks.push(`$$\n  ${formula}\n$$`);
        } else {
          const labelLine = label.trim() ? `\n  \\label{${label.trim()}}` : "";
          blocks.push(
            `\\begin{${env}}\n  ${formula}${labelLine}\n\\end{${env}}`
          );
        }
        continue;
      }

      // Abstract / Callout environment
      if (el.dataset.latexEnv) {
        flushInlineAcc();
        const env = el.dataset.latexEnv;
        const innerParas: string[] = [];
        for (const sub of Array.from(el.childNodes)) {
          if (sub.nodeType === Node.ELEMENT_NODE) {
            const txt = cleanSerializedInline(
              Array.from(sub.childNodes).map(serializeInlineNodes).join("")
            );
            if (txt) innerParas.push(txt);
          } else if (sub.nodeType === Node.TEXT_NODE && sub.textContent?.trim()) {
            innerParas.push(escapePlainTextToLatex(sub.textContent.trim()));
          }
        }
        blocks.push(
          `\\begin{${env}}\n${innerParas.join("\n\n")}\n\\end{${env}}`
        );
        continue;
      }

      // Headings (H1/H2 -> \section, H3 -> \subsection, H4 -> \subsubsection)
      if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") {
        flushInlineAcc();
        const text = cleanSerializedInline(
          Array.from(el.childNodes).map(serializeInlineNodes).join("")
        );
        if (!text) continue;
        const starred = el.dataset.starred === "1" ? "*" : "";
        const cmd =
          tag === "h1" || tag === "h2"
            ? "section"
            : tag === "h3"
            ? "subsection"
            : "subsubsection";
        blocks.push(`\\${cmd}${starred}{${text}}`);
        continue;
      }

      // Native Lists (<ul> / <ol>)
      if (tag === "ul" || tag === "ol") {
        flushInlineAcc();
        const env = tag === "ol" ? "enumerate" : "itemize";
        const items = Array.from(el.querySelectorAll(":scope > li"))
          .map((li) =>
            cleanSerializedInline(
              Array.from(li.childNodes).map(serializeInlineNodes).join("")
            )
          )
          .filter(Boolean);
        if (items.length > 0) {
          blocks.push(
            `\\begin{${env}}\n${items
              .map((it) => `  \\item ${it}`)
              .join("\n")}\n\\end{${env}}`
          );
        }
        continue;
      }

      // Paragraphs & generic divs created by Enter key in contentEditable
      if (tag === "p" || tag === "div" || tag === "blockquote") {
        flushInlineAcc();
        const text = cleanSerializedInline(
          Array.from(el.childNodes).map(serializeInlineNodes).join("")
        );
        if (text) {
          if (tag === "blockquote") {
            blocks.push(`\\begin{quote}\n${text}\n\\end{quote}`);
          } else {
            blocks.push(text);
          }
        }
        continue;
      }

      // Inline element sitting directly at root level
      inlineAcc += serializeInlineNodes(el);
    }
    flushInlineAcc();
  };

  walkTopLevel(rootEl);

  let updatedPreamble = meta.preamble;
  if (meta.hasDocumentEnv && meta.hasTitleMacro) {
    updatedPreamble = replaceBalancedCommandArg(
      updatedPreamble,
      "title",
      updatedTitle
    );
    if (/\\author\s*\{/.test(updatedPreamble)) {
      updatedPreamble = replaceBalancedCommandArg(
        updatedPreamble,
        "author",
        updatedAuthor
      );
    }
    if (/\\date\s*\{/.test(updatedPreamble)) {
      updatedPreamble = replaceBalancedCommandArg(
        updatedPreamble,
        "date",
        updatedDate
      );
    }
  }

  const bodyStr = blocks.join("\n\n");
  if (!meta.hasDocumentEnv) {
    return `${bodyStr}\n`;
  }
  return `${updatedPreamble}\n${bodyStr}\n\n${meta.postamble}`;
}

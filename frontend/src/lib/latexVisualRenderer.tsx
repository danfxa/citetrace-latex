"use client";

import React from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

/**
 * Builds a document-wide map of `\label{...}` -> resolved academic number
 * (e.g. `eq:log1p` -> "1", `fig:arch` -> "2", `sec:intro` -> "1", `tab:data` -> "1")
 * so `\ref{...}` and `\eqref{...}` render like a real compiled PDF.
 */
export function buildLabelNumberMap(source: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = source.split(/\r?\n/);

  let h1 = 0;
  let h2 = 0;
  let h3 = 0;
  let fig = 0;
  let tab = 0;
  let eq = 0;

  let currentContext: "section" | "figure" | "table" | "equation" = "section";
  let currentNumber = "1";

  const registerLabel = (line: string) => {
    const m = /\\label\{([^}]+)\}/.exec(line);
    if (m) {
      map.set(m[1].trim(), currentNumber);
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/(?<!\\)%.*$/, "").trim();
    if (!line) continue;

    if (/^\\section(?!\*)\b/.test(line)) {
      h1++;
      h2 = 0;
      h3 = 0;
      currentContext = "section";
      currentNumber = `${h1}`;
    } else if (/^\\subsection(?!\*)\b/.test(line)) {
      h2++;
      h3 = 0;
      currentContext = "section";
      currentNumber = `${h1}.${h2}`;
    } else if (/^\\subsubsection(?!\*)\b/.test(line)) {
      h3++;
      currentContext = "section";
      currentNumber = `${h1}.${h2}.${h3}`;
    } else if (/\\begin\{figure\*?\}/.test(line)) {
      fig++;
      currentContext = "figure";
      currentNumber = `${fig}`;
    } else if (/\\begin\{table\*?\}/.test(line)) {
      tab++;
      currentContext = "table";
      currentNumber = `${tab}`;
    } else if (/\\begin\{(?:equation|align|gather|multline)\}/.test(line)) {
      eq++;
      currentContext = "equation";
      currentNumber = `${eq}`;
    } else if (
      currentContext === "equation" &&
      /\\\\/.test(line) &&
      !/\\(?:nonumber|notag)\b/.test(line) &&
      /\\label\{/.test(line)
    ) {
      // Multi-line align environment may have labels on subsequent numbered lines
      registerLabel(line);
      continue;
    }

    if (line.includes("\\label{")) {
      registerLabel(line);
    }
  }

  return map;
}

/**
 * Renders a LaTeX math expression into publication-grade HTML via KaTeX.
 */
export function renderKatexToHtml(
  rawFormula: string,
  displayMode: boolean
): string {
  let formula = rawFormula
    .replace(/\\label\{[^}]*\}/g, "")
    .replace(/\\(?:nonumber|notag)\b/g, "")
    .replace(/\\tag\{[^}]*\}/g, "")
    .trim();

  // If align/gather inner lines contain `&` or `\\` without an environment wrapper, wrap in `aligned`
  if (
    displayMode &&
    !/\\begin\{(?:aligned|align\*?|cases|matrix|pmatrix|bmatrix|vmatrix|array|gathered|split)\}/.test(
      formula
    ) &&
    (/(?<!\\)&/.test(formula) || /\\\\/.test(formula))
  ) {
    formula = `\\begin{aligned}${formula}\\end{aligned}`;
  }

  try {
    return katex.renderToString(formula || "\\;", {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return formula;
  }
}

export function KatexMath({
  formula,
  displayMode = false,
  className = "",
}: {
  formula: string;
  displayMode?: boolean;
  className?: string;
}) {
  const html = renderKatexToHtml(formula, displayMode);
  if (displayMode) {
    return (
      <div
        className={`overflow-x-auto py-1 text-slate-950 ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return (
    <span
      className={`inline-block align-baseline text-slate-950 ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * Reads a balanced `{...}` group starting at `startIndex` (which must point to `{`).
 */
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

function cleanPlainTypography(text: string): string {
  return text
    .replace(/~/g, "\u00A0")
    .replace(/---/g, "\u2014")
    .replace(/--/g, "\u2013")
    .replace(/``/g, "\u201C")
    .replace(/''/g, "\u201D")
    .replace(/`/g, "\u2018");
}

function formatTodayIndonesian(): string {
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

const INVISIBLE_NO_ARG_COMMANDS = new Set([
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

const SILENT_SINGLE_ARG_COMMANDS = new Set([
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

interface RenderContext {
  labelMap?: Map<string, string>;
  onClickCite?: (key: string) => void;
}

/**
 * Recursively parses inline LaTeX into clean React nodes with KaTeX math,
 * formatted bold/italic/code, resolved `\ref`/`\eqref`, clickable `\cite`,
 * and ZERO raw backslashes leaking to the visual canvas.
 */
function parseInlineNodes(
  input: string,
  ctx: RenderContext,
  keyPrefix = "n"
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let textBuf = "";
  let i = 0;
  let k = 0;

  const flushText = () => {
    if (textBuf) {
      nodes.push(
        <React.Fragment key={`${keyPrefix}-t-${k++}`}>
          {cleanPlainTypography(textBuf)}
        </React.Fragment>
      );
      textBuf = "";
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // 1. Inline math: $ ... $
    if (ch === "$" && input[i - 1] !== "\\") {
      // Display math $$ ... $$ inside inline text
      if (input[i + 1] === "$") {
        const end = input.indexOf("$$", i + 2);
        if (end > i + 2) {
          flushText();
          const formula = input.slice(i + 2, end);
          nodes.push(
            <KatexMath
              key={`${keyPrefix}-dm-${k++}`}
              formula={formula}
              displayMode={true}
            />
          );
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
          const formula = input.slice(i + 1, end);
          nodes.push(
            <KatexMath
              key={`${keyPrefix}-im-${k++}`}
              formula={formula}
              displayMode={false}
            />
          );
          i = end + 1;
          continue;
        }
      }
    }

    // 2. LaTeX commands starting with `\`
    if (ch === "\\") {
      const next = input[i + 1];
      if (!next) {
        i++;
        continue;
      }

      // Line break `\\` (with optional `[4pt]`)
      if (next === "\\") {
        flushText();
        let j = i + 2;
        if (input[j] === "*") j++;
        const opt = readOptionalBrackets(input, j);
        if (opt) j = opt.endIndex;
        nodes.push(<br key={`${keyPrefix}-br-${k++}`} />);
        i = j;
        continue;
      }

      // Inline math \( ... \)
      if (next === "(") {
        const end = input.indexOf("\\)", i + 2);
        if (end > i + 2) {
          flushText();
          nodes.push(
            <KatexMath
              key={`${keyPrefix}-pm-${k++}`}
              formula={input.slice(i + 2, end)}
              displayMode={false}
            />
          );
          i = end + 2;
          continue;
        }
      }

      // Display math \[ ... \]
      if (next === "[") {
        const end = input.indexOf("\\]", i + 2);
        if (end > i + 2) {
          flushText();
          nodes.push(
            <KatexMath
              key={`${keyPrefix}-bm-${k++}`}
              formula={input.slice(i + 2, end)}
              displayMode={true}
            />
          );
          i = end + 2;
          continue;
        }
      }

      // Single-character escapes: \%, \&, \_, \#, \$, \{, \}, \, , \; , \: , \! , \ (space)
      if (!/[a-zA-Z]/.test(next)) {
        if ("%&_${}#".includes(next)) {
          textBuf += next;
        } else if (next === "," || next === ";" || next === ":" || next === " ") {
          textBuf += "\u2009";
        } else if (next === "-") {
          // discretionary hyphen `\-`: invisible
        } else if (next === "!") {
          // negative thin space: invisible
        } else {
          textBuf += next;
        }
        i += 2;
        continue;
      }

      // Multi-letter command `\cmdName` (optional `*`)
      let j = i + 1;
      while (j < input.length && /[a-zA-Z]/.test(input[j])) j++;
      const cmd = input.slice(i + 1, j);
      if (input[j] === "*") j++;

      // Skip optional whitespace before bracket/brace arguments
      let argCursor = j;
      while (argCursor < input.length && input[argCursor] === " ") argCursor++;

      // Handle `\today`, `\LaTeX`, `\TeX`, `\quad`, `\qquad`, `\ldots`, `\dots`
      if (cmd === "today") {
        textBuf += formatTodayIndonesian();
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

      // Skip invisible formatting switches without consuming next plain word
      if (INVISIBLE_NO_ARG_COMMANDS.has(cmd)) {
        i = j;
        continue;
      }

      // Consume optional `[...]` arguments
      let optArg: string | null = null;
      const opt1 = readOptionalBrackets(input, argCursor);
      if (opt1) {
        optArg = opt1.content;
        argCursor = opt1.endIndex;
        const opt2 = readOptionalBrackets(input, argCursor);
        if (opt2) argCursor = opt2.endIndex;
      }

      // Silent single-arg commands (`\label{...}`, `\vspace{...}`, etc.)
      if (SILENT_SINGLE_ARG_COMMANDS.has(cmd)) {
        const grp = readBalancedGroup(input, argCursor);
        i = grp ? grp.endIndex : j;
        continue;
      }

      // Citations (`\cite`, `\citep`, `\citet`, `\parencite`, `\textcite`, `\autocite`, etc.)
      if (/^(?:cite|citep|citet|citealp|citealt|parencite|textcite|autocite|citeauthor|citeyear)$/.test(cmd)) {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          const keys = grp.content
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          nodes.push(
            <span
              key={`${keyPrefix}-cite-${k++}`}
              className="inline-flex items-center gap-0.5 mx-0.5 align-baseline"
            >
              {keys.map((ck) => (
                <button
                  key={ck}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    ctx.onClickCite?.(ck);
                  }}
                  title={`Klik untuk AI Cek Sitasi [${ck}] di PDF Sumber`}
                  className="inline-flex items-center rounded bg-amber-100/90 border border-amber-300 px-1.5 py-0.2 font-sans text-[11px] font-semibold text-amber-900 hover:bg-amber-200 transition"
                >
                  [{ck}
                  {optArg ? `, ${optArg}` : ""}]
                </button>
              ))}
            </span>
          );
          i = grp.endIndex;
          continue;
        }
      }

      // Cross-references: `\eqref{...}`, `\ref{...}`, `\autoref{...}`, `\cref{...}`
      if (/^(?:eqref|ref|autoref|cref|Cref|pageref)$/.test(cmd)) {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          const lbl = grp.content.trim();
          const resolved = ctx.labelMap?.get(lbl);
          const display =
            cmd === "eqref"
              ? `(${resolved ?? "?"})`
              : resolved ?? lbl.replace(/^[a-z]+:/i, "");
          nodes.push(
            <span
              key={`${keyPrefix}-ref-${k++}`}
              title={`Referensi silang: ${lbl}`}
              className="font-semibold text-sky-800"
            >
              {display}
            </span>
          );
          i = grp.endIndex;
          continue;
        }
      }

      // Hyperlinks: `\href{url}{text}` and `\url{url}`
      if (cmd === "href") {
        const g1 = readBalancedGroup(input, argCursor);
        const g2 = g1 ? readBalancedGroup(input, g1.endIndex) : null;
        if (g1 && g2) {
          flushText();
          nodes.push(
            <span
              key={`${keyPrefix}-href-${k++}`}
              title={g1.content}
              className="text-sky-700 underline decoration-sky-400/60"
            >
              {parseInlineNodes(g2.content, ctx, `${keyPrefix}-h${k}`)}
            </span>
          );
          i = g2.endIndex;
          continue;
        }
      }
      if (cmd === "url") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          nodes.push(
            <span
              key={`${keyPrefix}-url-${k++}`}
              className="font-mono text-[12px] text-sky-700 underline decoration-sky-400/60 break-all"
            >
              {grp.content}
            </span>
          );
          i = grp.endIndex;
          continue;
        }
      }

      // Colored text `\textcolor{color}{text}`
      if (cmd === "textcolor") {
        const g1 = readBalancedGroup(input, argCursor);
        const g2 = g1 ? readBalancedGroup(input, g1.endIndex) : null;
        if (g1 && g2) {
          flushText();
          nodes.push(
            <span key={`${keyPrefix}-col-${k++}`}>
              {parseInlineNodes(g2.content, ctx, `${keyPrefix}-c${k}`)}
            </span>
          );
          i = g2.endIndex;
          continue;
        }
      }

      // Footnotes `\footnote{...}`
      if (cmd === "footnote") {
        const grp = readBalancedGroup(input, argCursor);
        if (grp) {
          flushText();
          nodes.push(
            <sup
              key={`${keyPrefix}-fn-${k++}`}
              title={grp.content}
              className="ml-0.5 cursor-help rounded bg-slate-100 px-1 font-sans text-[9.5px] font-semibold text-slate-600"
            >
              [*]
            </sup>
          );
          i = grp.endIndex;
          continue;
        }
      }

      // Standard text styling commands (recursive!)
      const grp = readBalancedGroup(input, argCursor);
      if (grp) {
        flushText();
        const innerNodes = parseInlineNodes(
          grp.content,
          ctx,
          `${keyPrefix}-${cmd}${k}`
        );
        if (cmd === "textbf" || cmd === "bf") {
          nodes.push(
            <strong key={`${keyPrefix}-b-${k++}`} className="font-bold text-slate-950">
              {innerNodes}
            </strong>
          );
        } else if (cmd === "textit" || cmd === "emph" || cmd === "textsl" || cmd === "it") {
          nodes.push(
            <em key={`${keyPrefix}-i-${k++}`} className="italic">
              {innerNodes}
            </em>
          );
        } else if (cmd === "texttt" || cmd === "tt") {
          nodes.push(
            <code
              key={`${keyPrefix}-tt-${k++}`}
              className="rounded bg-slate-100 px-1 py-0.2 font-mono text-[12.5px] text-slate-800"
            >
              {innerNodes}
            </code>
          );
        } else if (cmd === "underline") {
          nodes.push(
            <span key={`${keyPrefix}-u-${k++}`} className="underline">
              {innerNodes}
            </span>
          );
        } else if (cmd === "textsc") {
          nodes.push(
            <span
              key={`${keyPrefix}-sc-${k++}`}
              className="uppercase tracking-wider text-[0.9em]"
            >
              {innerNodes}
            </span>
          );
        } else if (cmd === "textsuperscript") {
          nodes.push(<sup key={`${keyPrefix}-sup-${k++}`}>{innerNodes}</sup>);
        } else if (cmd === "textsubscript") {
          nodes.push(<sub key={`${keyPrefix}-sub-${k++}`}>{innerNodes}</sub>);
        } else {
          // Unknown command with `{arg}`: render inner content cleanly so NO raw `\cmd` leaks!
          nodes.push(
            <React.Fragment key={`${keyPrefix}-unk-${k++}`}>
              {innerNodes}
            </React.Fragment>
          );
        }
        i = grp.endIndex;
        continue;
      }

      // Stray valueless command without `{}`: strip silently so no raw `\` appears
      i = j;
      continue;
    }

    // 3. Bare braces `{...}` grouping (e.g. `{\bfseries text}` or `{K-means}`): unwrap cleanly!
    if (ch === "{") {
      const grp = readBalancedGroup(input, i);
      if (grp) {
        flushText();
        const isBoldGroup = /\\(?:bfseries|bf)\b/.test(grp.content);
        const isItalicGroup = /\\(?:itshape|it|em)\b/.test(grp.content);
        const inner = parseInlineNodes(
          grp.content,
          ctx,
          `${keyPrefix}-grp${k}`
        );
        if (isBoldGroup) {
          nodes.push(
            <strong key={`${keyPrefix}-gb-${k++}`} className="font-bold">
              {inner}
            </strong>
          );
        } else if (isItalicGroup) {
          nodes.push(
            <em key={`${keyPrefix}-gi-${k++}`} className="italic">
              {inner}
            </em>
          );
        } else {
          nodes.push(
            <React.Fragment key={`${keyPrefix}-g-${k++}`}>
              {inner}
            </React.Fragment>
          );
        }
        i = grp.endIndex;
        continue;
      }
    }

    // Stray closing brace: skip silently
    if (ch === "}") {
      i++;
      continue;
    }

    textBuf += ch;
    i++;
  }

  flushText();
  return nodes;
}

/**
 * Renders ANY LaTeX prose block (including embedded `\begin{equation}...\end{equation}`,
 * `\begin{align}...\end{align}`, `\[...\]`, `$$...$$`, inline `$...$`, `\textbf`, `\textit`,
 * `\eqref`, `\ref`, `\cite`, etc.) with real KaTeX typography and ZERO raw backslashes!
 */
export function RenderedLatexProse({
  text,
  labelMap,
  onClickCite,
  className = "",
}: {
  text: string;
  labelMap?: Map<string, string>;
  onClickCite?: (key: string) => void;
  className?: string;
}) {
  // Split out any embedded display math environments so they render as centered KaTeX equations
  const displayEnvRe =
    /(\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?)\}[\s\S]*?\\end\{\2\}|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$)/g;

  const segments = text.split(displayEnvRe);
  const ctx: RenderContext = { labelMap, onClickCite };

  const renderedParts: React.ReactNode[] = [];
  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    if (!seg) continue;

    // Capturing group #2 from split() is just the env name (e.g. "equation") — skip it!
    if (/^(?:equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?)$/.test(seg)) {
      continue;
    }

    const envM =
      /^\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?)\}([\s\S]*?)\\end\{\1\}$/.exec(
        seg.trim()
      );
    if (envM) {
      const envName = envM[1];
      const inner = envM[2];
      const lblM = /\\label\{([^}]+)\}/.exec(inner);
      const eqNum = lblM && labelMap?.get(lblM[1].trim());
      renderedParts.push(
        <div
          key={`eq-${idx}`}
          className="my-3 flex items-center justify-between gap-4 px-2"
        >
          <span className="w-8 shrink-0" />
          <KatexMath
            formula={inner}
            displayMode={true}
            className="flex-1 text-center"
          />
          <span className="w-8 shrink-0 text-right font-serif text-sm text-slate-600">
            {!envName.endsWith("*") && eqNum ? `(${eqNum})` : ""}
          </span>
        </div>
      );
      continue;
    }

    if (
      (seg.trim().startsWith("\\[") && seg.trim().endsWith("\\]")) ||
      (seg.trim().startsWith("$$") && seg.trim().endsWith("$$"))
    ) {
      const inner = seg.trim().slice(2, -2);
      renderedParts.push(
        <div key={`dm-${idx}`} className="my-3 text-center">
          <KatexMath formula={inner} displayMode={true} />
        </div>
      );
      continue;
    }

    // Regular inline prose (strip LaTeX comments `%...` cleanly)
    const proseWithoutComments = seg
      .replace(/(?<!\\)%.*$/gm, "")
      .replace(/\n+/g, " ");
    if (proseWithoutComments.trim()) {
      renderedParts.push(
        <span key={`pr-${idx}`}>
          {parseInlineNodes(proseWithoutComments, ctx, `p${idx}`)}
        </span>
      );
    }
  }

  return <div className={className}>{renderedParts}</div>;
}

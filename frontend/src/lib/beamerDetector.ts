/**
 * Helpers to detect LaTeX presentation files (Beamer) and extract per-slide
 * speaker notes (\note{...}) from .tex source code.
 */

export function isBeamerLatex(texContent?: string | null): boolean {
  if (!texContent) return false;
  const stripped = texContent.replace(/%.*$/gm, "");
  if (/\\documentclass(?:\[[^\]]*\])?\{\s*beamer\s*\}/i.test(stripped)) {
    return true;
  }
  if (/\\begin\{\s*frame\s*\}/i.test(stripped)) {
    return true;
  }
  return false;
}

export interface ParsedFrameMeta {
  index: number;
  title: string;
  notes: string[];
}

function extractBalancedArg(source: string, startBraceIdx: number): string {
  if (source[startBraceIdx] !== "{") return "";
  let depth = 0;
  let i = startBraceIdx;
  for (; i < source.length; i++) {
    const ch = source[i];
    if (ch === "\\" && i + 1 < source.length) {
      i++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return source.slice(startBraceIdx + 1, i);
      }
    }
  }
  return source.slice(startBraceIdx + 1);
}

export function extractBeamerFramesMeta(
  texContent?: string | null
): ParsedFrameMeta[] {
  if (!texContent) return [];
  const cleaned = texContent.replace(/(^|[^\\])%.*$/gm, "$1");
  const frames: ParsedFrameMeta[] = [];

  const frameRegex = /\\begin\{\s*frame\s*\}([\s\S]*?)\\end\{\s*frame\s*\}/gi;
  let match: RegExpExecArray | null;
  let idx = 1;

  while ((match = frameRegex.exec(cleaned)) !== null) {
    const body = match[1] ?? "";
    let title = `Slide ${idx}`;

    // Check \frametitle{...}
    const ftMatch = /\\frametitle\s*\{/.exec(body);
    if (ftMatch) {
      const braceIdx = body.indexOf("{", ftMatch.index);
      const extracted = extractBalancedArg(body, braceIdx)
        .replace(/\\[a-zA-Z]+\s*(\{([^}]*)\})?/g, "$2")
        .replace(/\s+/g, " ")
        .trim();
      if (extracted) title = extracted;
    } else {
      // Check \begin{frame}{Title} or \begin{frame}[fragile]{Title}
      const trimmedStart = body.replace(/^\s*(?:\[[^\]]*\])?\s*/, "");
      if (trimmedStart.startsWith("{")) {
        const extracted = extractBalancedArg(trimmedStart, 0)
          .replace(/\\[a-zA-Z]+\s*(\{([^}]*)\})?/g, "$2")
          .replace(/\s+/g, " ")
          .trim();
        if (extracted) title = extracted;
      }
    }

    // Extract \note{...} or \note<...>{...}
    const notes: string[] = [];
    const noteRegex = /\\note(?:<[^>]*>)?(?:\[[^\]]*\])?\s*\{/g;
    let noteMatch: RegExpExecArray | null;
    while ((noteMatch = noteRegex.exec(body)) !== null) {
      const braceIdx = body.indexOf("{", noteMatch.index);
      const rawNote = extractBalancedArg(body, braceIdx)
        .replace(/\\item\b/g, "\n• ")
        .replace(/\\[a-zA-Z]+\s*\{([^}]*)\}/g, "$1")
        .replace(/\s+\n/g, "\n")
        .trim();
      if (rawNote) notes.push(rawNote);
    }

    frames.push({ index: idx, title, notes });
    idx++;
  }

  return frames;
}

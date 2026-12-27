import { CitationOccurrence, DetectedCitation, ProjectFile } from "@/types/project";

const CITE_REGEX =
  /\\(?:cite|citep|citet|citealp|citealt|parencite|textcite|autocite)\*?(?:\[[^\]]*\])*\{([^}]+)\}/g;

/**
 * Given the full LaTeX source and a 0-based character offset (cursor position),
 * extracts the surrounding sentence and any `\cite{...}` keys within it.
 */
export function extractCitationAtOffset(
  fullText: string,
  cursorOffset: number,
  lineNumber: number
): DetectedCitation | null {
  if (!fullText) return null;

  let clampedOffset = Math.max(0, Math.min(cursorOffset, fullText.length));
  // If cursor sits right after sentence-ending punctuation (e.g. `\cite{key}.|`), step back inside the sentence
  if (
    clampedOffset > 0 &&
    /[.!?\n]/.test(fullText[clampedOffset - 1] ?? "") &&
    (clampedOffset === fullText.length || /\s/.test(fullText[clampedOffset] ?? " "))
  ) {
    clampedOffset = Math.max(0, clampedOffset - 1);
  }

  const NON_TERMINAL_ABBREVS = [
    "al.",
    "dkk.",
    "e.g.",
    "i.e.",
    "fig.",
    "eq.",
    "tab.",
    "sec.",
    "vol.",
    "no.",
    "pp.",
    "hal.",
    "vs.",
    "dr.",
    "prof.",
  ];

  let start = clampedOffset;
  while (start > 0) {
    const ch = fullText[start - 1];
    if (ch === "\n" && start >= 2 && fullText[start - 2] === "\n") {
      break;
    }
    if (
      (ch === "." || ch === "!" || ch === "?") &&
      /\s/.test(fullText[start] ?? " ")
    ) {
      const preceding = fullText
        .slice(Math.max(0, start - 7), start)
        .toLowerCase();
      if (!NON_TERMINAL_ABBREVS.some((ab) => preceding.endsWith(ab))) {
        break;
      }
    }
    start--;
  }

  let end = clampedOffset;
  while (end < fullText.length) {
    const ch = fullText[end];
    if (ch === "\n" && fullText[end + 1] === "\n") {
      break;
    }
    if (
      (ch === "." || ch === "!" || ch === "?") &&
      /\s/.test(fullText[end + 1] ?? " ")
    ) {
      const recent = fullText
        .slice(Math.max(0, end - 6), end + 1)
        .toLowerCase();
      if (!NON_TERMINAL_ABBREVS.some((ab) => recent.endsWith(ab))) {
        end++;
        break;
      }
    }
    end++;
  }

  const rawSlice = fullText.slice(start, end);
  const cleanedSlice = rawSlice
    .replace(
      /^\s*\\(?:section|subsection|subsubsection|paragraph)\*?\{[^}]*\}\s*/g,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();

  if (!cleanedSlice) return null;

  const keys: string[] = [];
  let activeKey: string | null = null;
  CITE_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = CITE_REGEX.exec(rawSlice)) !== null) {
    const groupKeys = match[1]
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    keys.push(...groupKeys);

    const cmdStart = start + match.index;
    const cmdEnd = cmdStart + match[0].length;
    if (
      clampedOffset >= cmdStart &&
      clampedOffset <= cmdEnd &&
      groupKeys.length > 0
    ) {
      activeKey = groupKeys[0];
    }
  }

  const uniqueKeys = Array.from(new Set(keys));
  if (uniqueKeys.length === 0) {
    return null;
  }

  return {
    sentence: cleanedSlice,
    citationKeys: uniqueKeys,
    activeKey: activeKey ?? uniqueKeys[0],
    startOffset: start,
    endOffset: end,
    lineNumber,
  };
}

export interface BibEntrySummary {
  key: string;
  type: string;
  title?: string;
  author?: string;
  year?: string;
  doi?: string;
  file?: string;
}

/**
 * Extracts BibTeX entries from `.bib` file contents for editor auto-completion
 * and automatic PDF-to-citation matching.
 */
export function parseBibEntries(bibContent: string): BibEntrySummary[] {
  const entries: BibEntrySummary[] = [];
  const entryRegex = /@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n@\w+\s*\{|$)/g;

  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(bibContent)) !== null) {
    const type = match[1].toLowerCase();
    if (type === "comment" || type === "preamble" || type === "string") continue;

    const key = match[2].trim();
    const body = match[3];

    const extractField = (fieldName: string): string | undefined => {
      const fieldRegex = new RegExp(
        `\\b${fieldName}\\s*=\\s*(?:[\\{"]([\\s\\S]*?)[\\}"]|(\\d{4}))\\s*(?:,|\\n|$)`,
        "i"
      );
      const fm = fieldRegex.exec(body);
      const rawVal = fm?.[1] ?? fm?.[2];
      return rawVal
        ? rawVal.replace(/[{}]/g, "").replace(/\s+/g, " ").trim()
        : undefined;
    };

    entries.push({
      key,
      type,
      title: extractField("title"),
      author: extractField("author"),
      year: extractField("year"),
      doi: extractField("doi"),
      file: extractField("file"),
    });
  }

  return entries;
}

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "using",
  "based",
  "study",
  "analysis",
  "pada",
  "untuk",
  "dengan",
  "dalam",
  "dari",
  "yang",
]);

function normalizeTokens(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Client-side heuristic matcher that links a PDF filename to the most likely
 * BibTeX citation key based on `file` field, exact key, title words, author surname, and year.
 */
export function matchPdfFilenameToBib(
  pdfFilename: string,
  bibEntries: BibEntrySummary[]
): string | null {
  if (bibEntries.length === 0) return null;

  const lowerName = pdfFilename.toLowerCase();
  const rawStem = pdfFilename.replace(/\.pdf$/i, "");
  const normStem = normalizeTokens(rawStem);
  const stemTokens = new Set(normStem.split(" ").filter(Boolean));

  let bestKey: string | null = null;
  let bestScore = 0;

  for (const entry of bibEntries) {
    let score = 0;
    const normKey = normalizeTokens(entry.key);

    // 1. Explicit `file = {:path/to/paper.pdf:PDF}` match
    if (entry.file) {
      const segments = entry.file
        .split(/[:;]/)
        .map((s) => s.split(/[\\/]/).pop()?.toLowerCase())
        .filter(Boolean);
      if (segments.includes(lowerName)) {
        return entry.key;
      }
    }

    // 2. Exact citation key match
    if (rawStem.toLowerCase() === entry.key.toLowerCase() || normStem === normKey) {
      return entry.key;
    }

    // 3. Key contained as distinct substring
    if (normKey.length >= 5 && normStem.includes(normKey)) {
      score = Math.max(score, 0.86);
    }

    // 4. Title token overlap + author surname + year
    const titleWords = normalizeTokens(entry.title ?? "")
      .split(" ")
      .filter((w) => w.length >= 4 && !STOPWORDS.has(w));

    let titleRatio = 0;
    if (titleWords.length > 0) {
      const hits = titleWords.filter((w) => stemTokens.has(w)).length;
      titleRatio = hits / titleWords.length;
    }

    const firstAuthor = (entry.author ?? "").split(" and ")[0].trim();
    const surname = firstAuthor.includes(",")
      ? normalizeTokens(firstAuthor.split(",")[0])
      : normalizeTokens(firstAuthor).split(" ").pop() ?? "";

    const authorHit = surname.length >= 3 && normStem.includes(surname);
    const yearHit =
      Boolean(entry.year) &&
      entry.year!.length === 4 &&
      normStem.includes(entry.year!);

    let heuristic = titleRatio * 0.72;
    if (authorHit) heuristic += 0.22;
    if (yearHit) heuristic += 0.14;

    score = Math.max(score, heuristic);

    if (score > bestScore) {
      bestScore = score;
      bestKey = entry.key;
    }
  }

  return bestScore >= 0.36 ? bestKey : null;
}

/**
 * Scans all .tex files in the project to track every location where references
 * are cited, returning a mapping of citationKey -> CitationOccurrence[].
 */
export function findAllCitationsInProject(
  latexFiles: ProjectFile[]
): Map<string, CitationOccurrence[]> {
  const result = new Map<string, CitationOccurrence[]>();
  const texFiles = latexFiles.filter((f) => f.kind === "tex" && f.content);

  const citePattern =
    /\\(?:cite|citep|citet|citealp|citealt|parencite|textcite|autocite)\*?(?:\[[^\]]*\])*\{([^}]+)\}/g;

  for (const file of texFiles) {
    const lines = (file.content ?? "").split("\n");

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const lineText = lines[lineIdx];
      const trimmed = lineText.trim();
      if (!trimmed || trimmed.startsWith("%")) continue;

      citePattern.lastIndex = 0;
      let match: RegExpExecArray | null;

      while ((match = citePattern.exec(lineText)) !== null) {
        const keys = match[1]
          .split(",")
          .map((k) => k.trim())
          .filter(Boolean);

        for (const key of keys) {
          const occ: CitationOccurrence = {
            fileId: file.id,
            fileName: file.name,
            lineNumber: lineIdx + 1,
            sentence: trimmed,
            citationKey: key,
          };

          const existing = result.get(key);
          if (existing) {
            existing.push(occ);
          } else {
            result.set(key, [occ]);
          }
        }
      }
    }
  }

  return result;
}


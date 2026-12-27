"use client";

import { BoundingBox } from "@/types/project";

export interface ExtractedPdfSentence {
  page_number: number;
  page_width: number;
  page_height: number;
  text: string;
  union_bbox: BoundingBox;
  line_bboxes: BoundingBox[];
}

interface RawWordBox {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  lineKey: number;
}

const ACADEMIC_ABBREVIATIONS = new Set([
  "al.",
  "dkk.",
  "fig.",
  "figs.",
  "eq.",
  "eqs.",
  "sec.",
  "secs.",
  "tab.",
  "tabs.",
  "ref.",
  "refs.",
  "e.g.",
  "i.e.",
  "vs.",
  "cf.",
  "dr.",
  "prof.",
  "mr.",
  "mrs.",
  "ms.",
  "inc.",
  "ltd.",
  "vol.",
  "no.",
  "nos.",
  "pp.",
  "p.",
  "hal.",
  "ca.",
  "approx.",
  "dept.",
  "univ.",
  "proc.",
  "intl.",
]);

const REFERENCE_SECTION_HEADING_RE =
  /^(?:(?:\d+|[ivxlc]+)\.?\s+)?(?:references|bibliography|daftar\s+pustaka|works\s+cited|literature\s+cited|cited\s+literature|referensi|kepustakaan|pustaka\s+acuan)\s*$/i;

const APPENDIX_SECTION_HEADING_RE =
  /^(?:(?:[a-z]|\d+)\.?\s+)?(?:appendix|appendices|lampiran|supplementary\s+material)\b/i;

const ACKNOWLEDGMENT_HEADING_RE =
  /^(?:(?:\d+|[ivxlc]+)\.?\s+)?(?:acknowledg(?:e)?ments?|funding|conflict\s+of\s+interest|competing\s+interests|author\s+contributions|ucapan\s+terima\s+kasih)\s*$/i;

const sentenceCache = new Map<string, ExtractedPdfSentence[]>();

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function makeBbox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  pageWidth: number,
  pageHeight: number
): BoundingBox {
  const pw = Math.max(pageWidth, 1);
  const ph = Math.max(pageHeight, 1);
  return {
    x0: +x0.toFixed(2),
    y0: +y0.toFixed(2),
    x1: +x1.toFixed(2),
    y1: +y1.toFixed(2),
    nx0: +clamp01(x0 / pw).toFixed(6),
    ny0: +clamp01(y0 / ph).toFixed(6),
    nx1: +clamp01(x1 / pw).toFixed(6),
    ny1: +clamp01(y1 / ph).toFixed(6),
  };
}

function isSentenceBoundary(currentWord: string, nextWord: string | null): boolean {
  const stripped = currentWord.replace(/["')\]}]+$/, "");
  if (!stripped || !/[.!?]$/.test(stripped)) return false;

  const lower = stripped.toLowerCase();
  if (ACADEMIC_ABBREVIATIONS.has(lower)) return false;
  if (/^[A-Z]\.$/.test(stripped)) return false;
  if (/^(?:[A-Za-z]\.){2,}$/.test(stripped)) return false;

  if (nextWord === null) return true;
  const nextClean = nextWord.replace(/^["'([{\]}]+/, "");
  if (!nextClean) return false;
  return /^[A-Z0-9]/.test(nextClean);
}

/**
 * Detects bibliography/reference entries, affiliations, and pure non-prose junk
 * while preserving metric-heavy scientific body sentences.
 */
function isLikelyReferenceOrMetadata(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 22) return true;

  if (/^\[\d{1,3}\]\s+[A-Z]/.test(trimmed)) return true;
  if (
    /^\d{1,3}\.\s+[A-Z][a-zA-Z'-]+,?\s+[A-Z]\./.test(trimmed) &&
    /(?:19|20)\d{2}/.test(trimmed)
  ) {
    return true;
  }

  let bibSignals = 0;
  const initialMatches =
    trimmed.match(
      /\b[A-Z]\.\s*(?:[A-Z]\.\s*)?[A-Z][a-z]{2,}\b|\b[A-Z][a-z]{2,},\s*[A-Z]\./g
    ) ?? [];
  if (initialMatches.length >= 2) bibSignals += 2;
  else if (
    initialMatches.length === 1 &&
    /^\s*[A-Z][a-z]+,\s*[A-Z]\./.test(trimmed)
  ) {
    bibSignals += 2;
  }

  if (
    /\b(?:pp\.?\s*\d+[-–]\d+|vol\.?\s*\d+|no\.?\s*\d+|pages?\s+\d+[-–]\d+)\b/i.test(
      trimmed
    )
  ) {
    bibSignals += 2;
  }
  if (/\b(?:doi:|doi\.org|arxiv:|isbn\b|issn\b|https?:\/\/)/i.test(trimmed)) {
    bibSignals += 2;
  }
  if (
    /\b(?:proceedings\s+of|in:\s*proc|ieee\s+trans|acm\s+trans|journal\s+of|springer|elsevier|wiley|mit\s+press|cambridge\s+university\s+press|advances\s+in\s+neural|icml|neurips|cvpr|acl|emnlp|aaai)\b/i.test(
      trimmed
    ) &&
    /(?:19|20)\d{2}/.test(trimmed)
  ) {
    bibSignals += 2;
  }
  if (/\((?:19|20)\d{2}[a-z]?\)\./.test(trimmed)) {
    bibSignals += 1;
  }
  if (bibSignals >= 3) return true;

  if (
    /@[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed) ||
    /\b(?:corresponding\s+author|received\s+\d+|accepted\s+\d+|published\s+online|all\s+rights\s+reserved|©\s*(?:19|20)\d{2})\b/i.test(
      trimmed
    )
  ) {
    return true;
  }

  // Softened ratio so scientific findings with metrics/percentages are preserved
  const letters = (trimmed.match(/[a-zA-Z]/g) ?? []).length;
  const digits = (trimmed.match(/\d/g) ?? []).length;
  if (letters < Math.max(14, Math.floor(trimmed.length * 0.42))) return true;
  if (digits > letters * 0.75) return true;

  return false;
}

/**
 * Orders words in true human reading order, automatically detecting 2-column
 * academic layouts (IEEE/ACM/Elsevier) so left and right columns never interleave.
 */
function orderWordsIntoVisualLines(
  rawWords: RawWordBox[],
  pageWidth: number
): RawWordBox[][] {
  if (rawWords.length === 0) return [];

  const midX = pageWidth * 0.5;
  const gutterLeft = pageWidth * 0.46;
  const gutterRight = pageWidth * 0.54;

  let leftCount = 0;
  let rightCount = 0;
  let crossCount = 0;

  for (const w of rawWords) {
    if (w.x1 <= gutterLeft) leftCount++;
    else if (w.x0 >= gutterRight) rightCount++;
    else if (w.x0 < gutterLeft && w.x1 > gutterRight) crossCount++;
  }

  const isTwoColumn =
    rawWords.length >= 40 &&
    leftCount >= 18 &&
    rightCount >= 18 &&
    crossCount / rawWords.length < 0.08;

  const groupColumnLines = (words: RawWordBox[]): RawWordBox[][] => {
    const sorted = [...words].sort((a, b) =>
      Math.abs(a.y0 - b.y0) <= 5 ? a.x0 - b.x0 : a.y0 - b.y0
    );
    const lines: RawWordBox[][] = [];
    for (const w of sorted) {
      const lastLine = lines[lines.length - 1];
      if (lastLine && Math.abs(lastLine[0].y0 - w.y0) <= 5.5) {
        lastLine.push(w);
      } else {
        lines.push([w]);
      }
    }
    for (const line of lines) {
      line.sort((a, b) => a.x0 - b.x0);
    }
    return lines;
  };

  if (!isTwoColumn) {
    return groupColumnLines(rawWords);
  }

  // Separate full-width header/title/abstract spans (above/below 2-column body) from column words
  const topFullWidth: RawWordBox[] = [];
  const leftCol: RawWordBox[] = [];
  const rightCol: RawWordBox[] = [];

  // Find Y coordinate where two-column flow starts
  const rightMinY = Math.min(
    ...rawWords.filter((w) => w.x0 >= gutterRight).map((w) => w.y0)
  );

  for (const w of rawWords) {
    if (w.y0 < rightMinY - 12) {
      topFullWidth.push(w);
    } else if ((w.x0 + w.x1) / 2 < midX) {
      leftCol.push(w);
    } else {
      rightCol.push(w);
    }
  }

  return [
    ...groupColumnLines(topFullWidth),
    ...groupColumnLines(leftCol),
    ...groupColumnLines(rightCol),
  ];
}

function computeBboxes(
  words: RawWordBox[],
  pageWidth: number,
  pageHeight: number
): { lineBboxes: BoundingBox[]; unionBbox: BoundingBox } {
  const lineGroups = new Map<string, RawWordBox[]>();
  for (const w of words) {
    // Include coarse column bucket so 2-column highlights stay crisp per line
    const colBucket = w.x0 >= pageWidth * 0.5 ? "R" : "L";
    const key = `${colBucket}:${w.lineKey}`;
    const arr = lineGroups.get(key);
    if (arr) arr.push(w);
    else lineGroups.set(key, [w]);
  }

  const lineBboxes: BoundingBox[] = [];
  for (const grp of Array.from(lineGroups.values())) {
    const lx0 = Math.min(...grp.map((g) => g.x0));
    const ly0 = Math.min(...grp.map((g) => g.y0));
    const lx1 = Math.max(...grp.map((g) => g.x1));
    const ly1 = Math.max(...grp.map((g) => g.y1));
    lineBboxes.push(makeBbox(lx0, ly0, lx1, ly1, pageWidth, pageHeight));
  }

  const ux0 = Math.min(...words.map((g) => g.x0));
  const uy0 = Math.min(...words.map((g) => g.y0));
  const ux1 = Math.max(...words.map((g) => g.x1));
  const uy1 = Math.max(...words.map((g) => g.y1));

  return {
    lineBboxes,
    unionBbox: makeBbox(ux0, uy0, ux1, uy1, pageWidth, pageHeight),
  };
}

/**
 * Extracts clean academic body sentences and exact physical bounding boxes
 * directly in the browser via `pdfjs-dist`, with automatic 2-column reading
 * order and References/Bibliography exclusion.
 */
export async function extractPdfSentencesFromUrl(
  pdfUrl: string,
  maxPages = 60
): Promise<ExtractedPdfSentence[]> {
  const cacheKey = `v3:${pdfUrl}`;
  const cached = sentenceCache.get(cacheKey);
  if (cached) return cached;

  const { pdfjs } = await import("react-pdf");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const res = await fetch(pdfUrl);
  if (!res.ok) {
    throw new Error(
      `File PDF tidak dapat dibaca (HTTP ${res.status}). Silakan unggah ulang PDF di tab Referensi PDF.`
    );
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: bytes });
  const pdfDoc = await loadingTask.promise;

  const extracted: ExtractedPdfSentence[] = [];
  const totalPages = Math.min(pdfDoc.numPages, maxPages);
  let inReferencesSection = false;
  let inAcknowledgmentSection = false;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });
    const pageWidth = viewport.width;
    const pageHeight = viewport.height;

    const textContent = await page.getTextContent();
    const rawWords: RawWordBox[] = [];

    for (const item of textContent.items) {
      if (!("str" in item) || !item.str || !item.str.trim()) continue;
      const str = item.str.trim();
      const tx = item.transform;
      const fontHeight = Math.max(Math.hypot(tx[2], tx[3]), 8);
      const x0 = tx[4];
      const yBottom = pageHeight - tx[5];
      const y0 = Math.max(0, yBottom - fontHeight * 0.9);
      const y1 = Math.min(pageHeight, yBottom + fontHeight * 0.2);

      // Skip running headers & footers (extreme top/bottom 4% of page)
      const ny0 = y0 / Math.max(pageHeight, 1);
      const ny1 = y1 / Math.max(pageHeight, 1);
      if (ny1 < 0.04 || ny0 > 0.95) continue;

      const itemWidth = Math.max(item.width || str.length * fontHeight * 0.45, 2);
      const lineKey = Math.round(y0 / 6);

      const parts = str.split(/\s+/).filter(Boolean);
      if (parts.length <= 1) {
        rawWords.push({
          text: str,
          x0,
          y0,
          x1: x0 + itemWidth,
          y1,
          lineKey,
        });
      } else {
        const totalChars = Math.max(str.length, 1);
        let cursorChar = 0;
        for (const word of parts) {
          const idx = str.indexOf(word, cursorChar);
          const startFrac = (idx >= 0 ? idx : cursorChar) / totalChars;
          const endFrac =
            ((idx >= 0 ? idx : cursorChar) + word.length) / totalChars;
          rawWords.push({
            text: word,
            x0: x0 + itemWidth * startFrac,
            y0,
            x1: x0 + itemWidth * endFrac,
            y1,
            lineKey,
          });
          cursorChar = (idx >= 0 ? idx : cursorChar) + word.length;
        }
      }
    }

    if (rawWords.length === 0) continue;

    const visualLines = orderWordsIntoVisualLines(rawWords, pageWidth);
    const bodyWords: RawWordBox[] = [];
    const canEnterReferences =
      totalPages <= 2 || pageNum >= Math.max(2, Math.floor(totalPages * 0.35));

    for (const lineWords of visualLines) {
      const lineText = lineWords
        .map((w) => w.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      const compactHeading = lineText.replace(/^([A-Za-z]\s+){5,}[A-Za-z]$/, (m) =>
        m.replace(/\s+/g, "")
      );

      if (
        canEnterReferences &&
        lineText.length <= 48 &&
        REFERENCE_SECTION_HEADING_RE.test(compactHeading)
      ) {
        inReferencesSection = true;
        inAcknowledgmentSection = false;
        continue;
      }

      if (
        inReferencesSection &&
        lineText.length <= 64 &&
        APPENDIX_SECTION_HEADING_RE.test(compactHeading)
      ) {
        inReferencesSection = false;
        inAcknowledgmentSection = false;
      }

      if (
        canEnterReferences &&
        !inReferencesSection &&
        lineText.length <= 48 &&
        ACKNOWLEDGMENT_HEADING_RE.test(compactHeading)
      ) {
        inAcknowledgmentSection = true;
        continue;
      }

      if (inReferencesSection || inAcknowledgmentSection) {
        continue;
      }

      bodyWords.push(...lineWords);
    }

    if (bodyWords.length === 0) continue;

    let currentWords: RawWordBox[] = [];
    const flushSentence = () => {
      if (currentWords.length < 4) {
        currentWords = [];
        return;
      }
      const joined = currentWords
        .map((w) => w.text)
        .join(" ")
        .replace(/(\w)-\s+([a-z])/g, "$1$2")
        .replace(/\s+/g, " ")
        .trim();

      if (!isLikelyReferenceOrMetadata(joined)) {
        const { lineBboxes, unionBbox } = computeBboxes(
          currentWords,
          pageWidth,
          pageHeight
        );
        extracted.push({
          page_number: pageNum,
          page_width: +pageWidth.toFixed(2),
          page_height: +pageHeight.toFixed(2),
          text: joined,
          union_bbox: unionBbox,
          line_bboxes: lineBboxes,
        });
      }
      currentWords = [];
    };

    for (let i = 0; i < bodyWords.length; i++) {
      const w = bodyWords[i];
      currentWords.push(w);
      const nextText = i + 1 < bodyWords.length ? bodyWords[i + 1].text : null;
      if (isSentenceBoundary(w.text, nextText) || currentWords.length >= 85) {
        flushSentence();
      }
    }
    flushSentence();
  }

  if (sentenceCache.size >= 15) {
    const oldest = sentenceCache.keys().next().value;
    if (oldest) sentenceCache.delete(oldest);
  }
  sentenceCache.set(cacheKey, extracted);
  return extracted;
}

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
  "ca.",
  "approx.",
  "dept.",
  "univ.",
  "proc.",
  "intl.",
]);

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

function computeBboxes(
  words: RawWordBox[],
  pageWidth: number,
  pageHeight: number
): { lineBboxes: BoundingBox[]; unionBbox: BoundingBox } {
  const lineGroups = new Map<number, RawWordBox[]>();
  for (const w of words) {
    const arr = lineGroups.get(w.lineKey);
    if (arr) arr.push(w);
    else lineGroups.set(w.lineKey, [w]);
  }

  const lineBboxes: BoundingBox[] = [];
  const sortedKeys = Array.from(lineGroups.keys()).sort((a, b) => a - b);
  for (const key of sortedKeys) {
    const grp = lineGroups.get(key)!;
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
 * Extracts academic sentences and exact physical bounding boxes directly in the
 * browser via `pdfjs-dist` (zero Python backend required). Results are cached per `pdfUrl`.
 */
export async function extractPdfSentencesFromUrl(
  pdfUrl: string,
  maxPages = 60
): Promise<ExtractedPdfSentence[]> {
  const cached = sentenceCache.get(pdfUrl);
  if (cached) return cached;

  const { pdfjs } = await import("react-pdf");
  // Always override pdfjs default ("pdf.worker.mjs") with our same-origin bundled worker
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  // Fetch PDF bytes directly so both blob: URLs and HTTP URLs load cleanly without CORS/worker quirks
  const res = await fetch(pdfUrl);
  if (!res.ok) {
    throw new Error(`File PDF tidak dapat dibaca (HTTP ${res.status}). Silakan unggah ulang PDF di tab Referensi PDF.`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: bytes });
  const pdfDoc = await loadingTask.promise;

  const extracted: ExtractedPdfSentence[] = [];
  const totalPages = Math.min(pdfDoc.numPages, maxPages);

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
      const tx = item.transform; // [scaleX, skewY, skewX, scaleY, x, y]
      const fontHeight = Math.max(Math.hypot(tx[2], tx[3]), 8);
      const x0 = tx[4];
      // PDF coordinates have origin at bottom-left; convert to top-left
      const yBottom = pageHeight - tx[5];
      const y0 = Math.max(0, yBottom - fontHeight * 0.9);
      const y1 = Math.min(pageHeight, yBottom + fontHeight * 0.2);
      const itemWidth = Math.max(item.width || str.length * fontHeight * 0.45, 2);

      // Quantize Y into ~6pt line buckets so words on the same visual line group cleanly
      const lineKey = Math.round(y0 / 6);

      // Split multi-word text items proportionally by character offset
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

    // Segment into sentences
    let currentWords: RawWordBox[] = [];
    const flushSentence = () => {
      if (currentWords.length < 4) {
        currentWords = [];
        return;
      }
      // Rejoin hyphenated line breaks
      const joined = currentWords
        .map((w) => w.text)
        .join(" ")
        .replace(/(\w)-\s+([a-z])/g, "$1$2")
        .replace(/\s+/g, " ")
        .trim();

      if (joined.length >= 20) {
        const alphaCount = (joined.match(/[a-zA-Z]/g) ?? []).length;
        if (alphaCount >= Math.max(10, Math.floor(joined.length * 0.4))) {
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
      }
      currentWords = [];
    };

    for (let i = 0; i < rawWords.length; i++) {
      const w = rawWords[i];
      currentWords.push(w);
      const nextText = i + 1 < rawWords.length ? rawWords[i + 1].text : null;
      if (isSentenceBoundary(w.text, nextText) || currentWords.length >= 90) {
        flushSentence();
      }
    }
    flushSentence();
  }

  // Keep memory bounded (max 15 PDFs cached in browser)
  if (sentenceCache.size >= 15) {
    const oldest = sentenceCache.keys().next().value;
    if (oldest) sentenceCache.delete(oldest);
  }
  sentenceCache.set(pdfUrl, extracted);
  return extracted;
}

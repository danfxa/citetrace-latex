import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { BoundingBox, CandidateMatch } from "@/types/project";
import { callGeminiFlashJson } from "@/lib/geminiModels";

export const runtime = "nodejs";
export const maxDuration = 60;

interface ClientSentenceSpan {
  page_number: number;
  page_width: number;
  page_height: number;
  text: string;
  union_bbox: BoundingBox;
  line_bboxes: BoundingBox[];
}

interface VerifyPayload {
  citation_key: string;
  draft_sentence: string;
  pdf_filename?: string | null;
  pdf_path?: string | null;
  top_k?: number;
  sentences?: ClientSentenceSpan[];
}

// ============================================================================
// Result Cache (0 API requests & 0 tokens on repeat checks)
// ============================================================================

const RESULT_CACHE_MAX = 150;
const RESULT_CACHE_TTL_MS = 30 * 60 * 1000;
const verifyResultCache = new Map<
  string,
  { expiresAt: number; payload: Record<string, unknown>; engine: string }
>();

function getCachedResult(key: string) {
  const hit = verifyResultCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    verifyResultCache.delete(key);
    return null;
  }
  verifyResultCache.delete(key);
  verifyResultCache.set(key, hit);
  return hit;
}

function setCachedResult(
  key: string,
  payload: Record<string, unknown>,
  engine: string
) {
  if (verifyResultCache.size >= RESULT_CACHE_MAX) {
    const oldest = verifyResultCache.keys().next().value;
    if (oldest) verifyResultCache.delete(oldest);
  }
  verifyResultCache.set(key, {
    expiresAt: Date.now() + RESULT_CACHE_TTL_MS,
    payload,
    engine,
  });
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function truncateForPrompt(text: string, maxChars = 340): string {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut) + "...";
}

function cleanLatexSentence(latexSentence: string): string {
  let text = latexSentence.replace(/(?<!\\)%.*$/gm, "");
  text = text.replace(
    /\\(?:cite|citep|citet|citealp|citealt|citeauthor|citeyear|nocite|parencite|textcite|autocite|ref|eqref|autoref|cref|label)\*?(?:\[[^\]]*\])*\{[^}]*\}/g,
    ""
  );
  for (let i = 0; i < 3; i++) {
    const next = text.replace(
      /\\(?:textbf|textit|emph|textrm|texttt|textsc|underline)\{([^{}]*)\}/g,
      "$1"
    );
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\$([^$]+)\$/g, "$1");
  text = text.replace(/\\([a-zA-Z]+)/g, "$1");
  text = text.replace(/[{}~]/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

// ============================================================================
// Layer 1: Server-Side Reference / Bibliography & Noise Filter
// ============================================================================

function isLikelyReferenceEntry(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 22) return true;

  if (/^\[\d{1,3}\]\s+[A-Z]/.test(trimmed)) return true;
  if (
    /^\d{1,3}\.\s+[A-Z][a-zA-Z'-]+,?\s+[A-Z]\./.test(trimmed) &&
    /(?:19|20)\d{2}/.test(trimmed)
  ) {
    return true;
  }
  if (
    /^(?:references|bibliography|daftar\s+pustaka|works\s+cited)\b/i.test(
      trimmed
    ) &&
    trimmed.length < 180
  ) {
    return true;
  }

  let signals = 0;
  const authorInitials =
    trimmed.match(
      /\b[A-Z]\.\s*(?:[A-Z]\.\s*)?[A-Z][a-z]{2,}\b|\b[A-Z][a-z]{2,},\s*[A-Z]\./g
    ) ?? [];
  if (authorInitials.length >= 2) signals += 2;
  else if (
    authorInitials.length === 1 &&
    /^[A-Z][a-z]+,\s*[A-Z]\./.test(trimmed)
  ) {
    signals += 2;
  }

  if (
    /\b(?:pp\.?\s*\d+[-–]\d+|vol\.?\s*\d+|no\.?\s*\d+|pages?\s+\d+[-–]\d+)\b/i.test(
      trimmed
    )
  ) {
    signals += 2;
  }
  if (/\b(?:doi:|doi\.org|arxiv:|isbn\b|issn\b|https?:\/\/)/i.test(trimmed)) {
    signals += 2;
  }
  if (
    /\b(?:proceedings\s+of|in:\s*proc|ieee\s+trans|acm\s+trans|journal\s+of|springer|elsevier|wiley|mit\s+press|cambridge\s+university\s+press|advances\s+in\s+neural|icml|neurips|cvpr|acl|emnlp|aaai)\b/i.test(
      trimmed
    ) &&
    /(?:19|20)\d{2}/.test(trimmed)
  ) {
    signals += 2;
  }
  if (/\((?:19|20)\d{2}[a-z]?\)\./.test(trimmed)) signals += 1;
  if (/\bet\s+al\.,?\s*\(?(?:19|20)\d{2}\)?\./i.test(trimmed)) signals += 2;

  if (signals >= 3) return true;

  if (
    /@[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed) ||
    /\b(?:corresponding\s+author|all\s+rights\s+reserved|©\s*(?:19|20)\d{2})\b/i.test(
      trimmed
    )
  ) {
    return true;
  }

  return false;
}

function filterBodySentences(rawSentences: ClientSentenceSpan[]): {
  bodySentences: ClientSentenceSpan[];
  filteredCount: number;
} {
  if (rawSentences.length === 0) {
    return { bodySentences: [], filteredCount: 0 };
  }

  const maxPage = Math.max(...rawSentences.map((s) => s.page_number));
  const latePageThreshold = Math.max(2, Math.floor(maxPage * 0.6));

  const pageStats = new Map<number, { total: number; refLike: number }>();
  const refFlags = rawSentences.map((s) => {
    const isRef = isLikelyReferenceEntry(s.text);
    const stat = pageStats.get(s.page_number) ?? { total: 0, refLike: 0 };
    stat.total++;
    if (isRef) stat.refLike++;
    pageStats.set(s.page_number, stat);
    return isRef;
  });

  const referenceDensePages = new Set<number>();
  for (const [pageNum, stat] of Array.from(pageStats.entries())) {
    if (
      pageNum >= latePageThreshold &&
      stat.total >= 3 &&
      stat.refLike / stat.total >= 0.4
    ) {
      referenceDensePages.add(pageNum);
    }
  }

  const kept: ClientSentenceSpan[] = [];
  for (let i = 0; i < rawSentences.length; i++) {
    const s = rawSentences[i];
    if (refFlags[i] || referenceDensePages.has(s.page_number)) {
      continue;
    }
    kept.push(s);
  }

  if (kept.length < Math.min(5, rawSentences.length)) {
    const softKept = rawSentences.filter((_, i) => !refFlags[i]);
    if (softKept.length >= 2) {
      return {
        bodySentences: softKept,
        filteredCount: rawSentences.length - softKept.length,
      };
    }
    return { bodySentences: rawSentences, filteredCount: 0 };
  }

  return {
    bodySentences: kept,
    filteredCount: rawSentences.length - kept.length,
  };
}

// ============================================================================
// Layer 2: Local BM25 Fallback (used ONLY if Gemini is unavailable or PDF is huge)
// ============================================================================

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "are", "was",
  "were", "have", "has", "had", "not", "but", "can", "will", "their", "they",
  "which", "when", "where", "what", "who", "also", "more", "than", "such",
  "been", "being", "between", "through", "over", "under", "about", "each",
  "other", "these", "those", "only", "both", "very", "most", "using", "used",
  "yang", "dan", "dari", "pada", "untuk", "dengan", "dalam", "adalah", "ini",
  "itu", "oleh", "sebagai", "atau", "juga", "dapat", "akan", "telah", "bahwa",
  "secara", "karena", "namun", "tetapi", "serta", "lebih", "sangat", "tidak",
  "antara", "melalui", "tersebut", "berdasarkan", "menggunakan", "digunakan",
  "merupakan", "menjadi", "memiliki", "sehingga", "ketika", "masih", "sudah",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function bm25ScoreSentences(query: string, sentences: string[]): number[] {
  const qTokens = Array.from(new Set(tokenize(query)));
  if (qTokens.length === 0) return sentences.map(() => 0);

  const N = Math.max(sentences.length, 1);
  const docFreq = new Map<string, number>();
  const tokenizedDocs = sentences.map((s) => {
    const uni = tokenize(s);
    for (const u of Array.from(new Set(uni))) {
      docFreq.set(u, (docFreq.get(u) ?? 0) + 1);
    }
    return uni;
  });

  const avgDl =
    tokenizedDocs.reduce((acc, d) => acc + d.length, 0) / N || 1;
  const k1 = 1.2;
  const b = 0.75;
  const idf = (term: string) => {
    const df = docFreq.get(term) ?? 0;
    return Math.log(1 + (N - df + 0.5) / (df + 0.5));
  };

  return tokenizedDocs.map((uni) => {
    if (uni.length === 0) return 0;
    const counts = new Map<string, number>();
    for (const t of uni) counts.set(t, (counts.get(t) ?? 0) + 1);

    let score = 0;
    let maxPossible = 0;
    const dlNorm = 1 - b + b * (uni.length / avgDl);
    for (const t of qTokens) {
      const termIdf = idf(t);
      maxPossible += termIdf;
      const tf = counts.get(t) ?? 0;
      if (tf > 0) {
        score += termIdf * ((tf * (k1 + 1)) / (tf + k1 * dlNorm));
      }
    }
    return maxPossible > 0 ? clamp01(score / (maxPossible * 1.4)) : 0;
  });
}

// ============================================================================
// Layer 3: Full-Document 1-Shot Semantic Search via Gemini Flash (100% Recall!)
// ============================================================================

interface FlashMatchResult {
  startIdx: number;
  endIdx: number;
  score: number;
  verdict: "strong" | "partial" | "weak";
  reason: string;
}

/**
 * Searches a chunk of numbered PDF body sentences directly with Gemini Flash
 * (NO BM25 bottleneck, NO embedding quota, works seamlessly across Indonesian↔English
 * and heavy synonym paraphrases!).
 */
async function searchChunkWithGeminiFlash(params: {
  draftClaim: string;
  chunk: Array<{ origIdx: number; page: number; text: string }>;
  topK: number;
  apiKey: string;
}): Promise<{ matches: FlashMatchResult[]; modelUsed: string } | null> {
  const { draftClaim, chunk, topK, apiKey } = params;

  const numberedPassages = chunk
    .map(
      (item, pos) =>
        `[${pos}] (p.${item.page}) ${truncateForPrompt(item.text, 340)}`
    )
    .join("\n");

  const prompt = `You are a precision academic citation tracer.
Find which exact sentence(s) in the numbered PDF body text below are the TRUE ORIGINAL SOURCE of the paraphrased manuscript claim.

Manuscript claim (may be paraphrased heavily and/or translated between Indonesian and English):
"""${truncateForPrompt(draftClaim, 550)}"""

Numbered PDF body sentences:
${numberedPassages}

Instructions:
1. Read ALL numbered sentences carefully. The claim may be a paraphrase or translation (Indonesian <-> English) of a single sentence [i] OR two adjacent sentences [i]..[i+1] on the same page.
2. Rank strictly by FACTUAL & SEMANTIC EQUIVALENCE (which sentence(s) actually state the exact idea, mechanism, definition, or finding in the claim—NOT merely sharing a broad topic).
3. Scoring rubric (BE HONEST AND CALIBRATED):
   - 0.82 to 0.99 ("strong"): Exact source sentence or accurate paraphrase/translation of the claim.
   - 0.50 to 0.81 ("partial"): Partially supports the claim or provides related context/evidence.
   - 0.20 to 0.49 ("weak"): Same general topic only, does NOT state the specific claim.
   - 0.00 to 0.19 ("weak"): Unrelated or bibliography/metadata.
4. Return STRICT JSON with the top ${Math.min(topK, chunk.length)} best matches sorted highest-score first:
{
  "results": [
    {
      "index": 12,
      "end_index": 12,
      "score": 0.93,
      "verdict": "strong",
      "reason": "1 kalimat singkat Bahasa Indonesia menjelaskan kecocokan makna dengan klaim naskah."
    }
  ]
}`;

  try {
    const { data, modelUsed } = await callGeminiFlashJson<{
      results?: Array<{
        index?: number;
        end_index?: number;
        score?: number;
        verdict?: string;
        reason?: string;
      }>;
    }>({
      prompt,
      apiKey,
      temperature: 0,
      maxOutputTokens: 1024,
      timeoutMs: 24000,
    });

    if (!Array.isArray(data?.results) || data.results.length === 0) {
      return null;
    }

    const seen = new Set<number>();
    const matches: FlashMatchResult[] = [];
    for (const r of data.results) {
      if (
        typeof r.index !== "number" ||
        !Number.isInteger(r.index) ||
        r.index < 0 ||
        r.index >= chunk.length ||
        typeof r.score !== "number"
      ) {
        continue;
      }
      const startOrig = chunk[r.index].origIdx;
      if (seen.has(startOrig)) continue;
      seen.add(startOrig);

      // Allow spanning up to 2 adjacent sentences on the same page if Flash indicated end_index
      let endPos = r.index;
      if (
        typeof r.end_index === "number" &&
        Number.isInteger(r.end_index) &&
        r.end_index > r.index &&
        r.end_index <= Math.min(r.index + 2, chunk.length - 1) &&
        chunk[r.end_index].page === chunk[r.index].page
      ) {
        endPos = r.end_index;
      }

      const score = clamp01(r.score);
      const verdict: "strong" | "partial" | "weak" =
        score >= 0.75 ? "strong" : score >= 0.45 ? "partial" : "weak";

      matches.push({
        startIdx: startOrig,
        endIdx: chunk[endPos].origIdx,
        score,
        verdict,
        reason: String(r.reason ?? "").trim(),
      });
    }

    return matches.length > 0 ? { matches, modelUsed } : null;
  } catch {
    return null;
  }
}

function mergeBoundingBoxes(boxes: BoundingBox[]): BoundingBox {
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
    nx0: Math.min(...boxes.map((b) => b.nx0)),
    ny0: Math.min(...boxes.map((b) => b.ny0)),
    nx1: Math.max(...boxes.map((b) => b.nx1)),
    ny1: Math.max(...boxes.map((b) => b.ny1)),
  };
}

function buildCandidateFromSpanRange(
  sentences: ClientSentenceSpan[],
  match: FlashMatchResult,
  rank: number
): CandidateMatch {
  const first = sentences[match.startIdx];
  const lastIdx = Math.min(
    Math.max(match.startIdx, match.endIdx),
    sentences.length - 1
  );

  // Merge adjacent same-page sentences if a paraphrase spanned 2 sentences
  const included: ClientSentenceSpan[] = [first];
  for (let i = match.startIdx + 1; i <= lastIdx; i++) {
    if (sentences[i].page_number === first.page_number) {
      included.push(sentences[i]);
    } else {
      break;
    }
  }

  const combinedText = included.map((s) => s.text).join(" ");
  const combinedLines = included.flatMap((s) =>
    s.line_bboxes.length > 0 ? s.line_bboxes : [s.union_bbox]
  );
  const combinedUnion = mergeBoundingBoxes(included.map((s) => s.union_bbox));

  return {
    rank,
    similarity_score: +match.score.toFixed(4),
    page_number: first.page_number,
    page_width: first.page_width,
    page_height: first.page_height,
    matched_sentence: combinedText,
    union_bbox: combinedUnion,
    line_bboxes: combinedLines,
    verdict: match.verdict,
    reason: match.reason || undefined,
  };
}

function scoreToVerdict(score: number): "strong" | "partial" | "weak" {
  if (score >= 0.75) return "strong";
  if (score >= 0.45) return "partial";
  return "weak";
}

// ============================================================================
// Main Route Handler: Full-Document 1-Shot Flash Tracing (0 Embedding Calls!)
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as VerifyPayload;
    const topK = payload.top_k ?? 3;
    const cleanedQuery =
      cleanLatexSentence(payload.draft_sentence || "") ||
      (payload.draft_sentence || "").trim();

    if (!cleanedQuery) {
      return NextResponse.json(
        { error: "Kalimat sitasi tidak boleh kosong." },
        { status: 400 }
      );
    }

    if (Array.isArray(payload.sentences) && payload.sentences.length > 0) {
      const rawSlice = payload.sentences.slice(0, 1200);
      const { bodySentences: sentences, filteredCount } =
        filterBodySentences(rawSlice);

      // Instant server-side result cache (0 API calls & 0 tokens on repeat clicks)
      const resultCacheKey = crypto
        .createHash("sha256")
        .update("v3-fulldoc|")
        .update(payload.pdf_filename ?? "")
        .update("|")
        .update(cleanedQuery.toLowerCase())
        .update("|")
        .update(String(sentences.length))
        .digest("hex");

      const cachedResult = getCachedResult(resultCacheKey);
      if (cachedResult) {
        return NextResponse.json(
          {
            ...cachedResult.payload,
            citation_key: payload.citation_key,
          },
          {
            status: 200,
            headers: {
              "X-Embedding-Engine": `${cachedResult.engine}:cache-hit`,
            },
          }
        );
      }

      const geminiKey =
        process.env.GEMINI_API_KEY?.trim() ||
        process.env.GOOGLE_API_KEY?.trim();

      let finalMatches: FlashMatchResult[] = [];
      let engineUsed = "bm25-local";

      if (geminiKey && sentences.length > 0) {
        // Partition clean body sentences into full-coverage chunks (~24,000 chars each, max 3 chunks)
        // For typical 5-25 page papers (<= ~240 sentences), this is ONLY 1 SINGLE API REQUEST with 100% recall!
        const MAX_CHUNK_CHARS = 24000;
        const MAX_CHUNK_SENTENCES = 240;
        const chunks: Array<Array<{ origIdx: number; page: number; text: string }>> =
          [];

        let currentChunk: Array<{ origIdx: number; page: number; text: string }> =
          [];
        let currentChars = 0;

        for (let i = 0; i < sentences.length; i++) {
          const s = sentences[i];
          const est = Math.min(s.text.length, 340) + 18;
          if (
            currentChunk.length > 0 &&
            (currentChunk.length >= MAX_CHUNK_SENTENCES ||
              currentChars + est > MAX_CHUNK_CHARS)
          ) {
            chunks.push(currentChunk);
            currentChunk = [];
            currentChars = 0;
          }
          currentChunk.push({ origIdx: i, page: s.page_number, text: s.text });
          currentChars += est;
        }
        if (currentChunk.length > 0) chunks.push(currentChunk);

        // If a massive book has > 3 chunks (> ~700 sentences), prioritize the 3 chunks with highest BM25 activity
        let selectedChunks = chunks;
        if (chunks.length > 3) {
          const lex = bm25ScoreSentences(
            cleanedQuery,
            sentences.map((s) => s.text)
          );
          selectedChunks = chunks
            .map((ch) => {
              const topScore = Math.max(...ch.map((c) => lex[c.origIdx] ?? 0));
              return { ch, topScore };
            })
            .sort((a, b) => b.topScore - a.topScore)
            .slice(0, 3)
            .map((x) => x.ch);
        }

        const chunkResults = await Promise.all(
          selectedChunks.map((chunk) =>
            searchChunkWithGeminiFlash({
              draftClaim: cleanedQuery,
              chunk,
              topK: Math.max(topK, 3),
              apiKey: geminiKey,
            })
          )
        );

        const validResults = chunkResults.filter(
          (r): r is { matches: FlashMatchResult[]; modelUsed: string } =>
            r !== null && r.matches.length > 0
        );

        if (validResults.length > 0) {
          const merged = validResults
            .flatMap((r) => r.matches)
            .sort((a, b) => b.score - a.score);

          // Deduplicate overlapping start indices
          const seenStart = new Set<number>();
          for (const m of merged) {
            if (!seenStart.has(m.startIdx)) {
              seenStart.add(m.startIdx);
              finalMatches.push(m);
            }
          }
          engineUsed = `flash-fulldoc:${validResults[0].modelUsed}:${selectedChunks.length}ch`;
        }
      }

      // Local BM25 fallback ONLY if Gemini Flash wasn't configured or failed
      if (finalMatches.length === 0) {
        const lexScores = bm25ScoreSentences(
          cleanedQuery,
          sentences.map((s) => s.text)
        );
        finalMatches = lexScores
          .map((score, idx) => ({
            startIdx: idx,
            endIdx: idx,
            score,
            verdict: scoreToVerdict(score),
            reason: "",
          }))
          .sort((a, b) => b.score - a.score);
        engineUsed = "bm25-local";
      }

      const candidates: CandidateMatch[] = finalMatches
        .slice(0, Math.min(Math.max(1, topK), sentences.length))
        .map((match, rankIdx) =>
          buildCandidateFromSpanRange(sentences, match, rankIdx + 1)
        );

      const responseBody = {
        citation_key: payload.citation_key,
        pdf_filename: payload.pdf_filename ?? "reference.pdf",
        cleaned_query: cleanedQuery,
        best_match: candidates[0],
        alternatives: candidates.slice(1),
        total_sentences_indexed: sentences.length,
        filtered_references_count: filteredCount,
        engine: engineUsed,
      };

      if (candidates.length > 0 && engineUsed.startsWith("flash-fulldoc")) {
        setCachedResult(resultCacheKey, responseBody, engineUsed);
      }

      return NextResponse.json(responseBody, {
        status: 200,
        headers: { "X-Embedding-Engine": engineUsed },
      });
    }

    if (
      process.env.NEXT_PUBLIC_APP_MODE === "cloud" ||
      process.env.NETLIFY === "true" ||
      process.env.VERCEL === "1"
    ) {
      return NextResponse.json(
        {
          error: `PDF sumber untuk sitasi '${payload.citation_key}' belum dipilih atau belum diunggah. Silakan unggah PDF referensi di tab Referensi PDF terlebih dahulu.`,
        },
        { status: 404 }
      );
    }

    const pythonEndpoints = [
      process.env.NLP_API_URL,
      "http://127.0.0.1:8000",
      "http://localhost:8000",
    ].filter(Boolean) as string[];

    let lastError: Error | null = null;
    for (const baseUrl of pythonEndpoints) {
      try {
        const res = await fetch(`${baseUrl}/api/citations/verify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(45000),
        });
        const data = await res.json().catch(() => null);
        return NextResponse.json(data ?? {}, { status: res.status });
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }

    return NextResponse.json(
      {
        error: `PDF sumber untuk sitasi '${payload.citation_key}' belum dipilih atau tidak dapat diekstrak. Pastikan PDF referensi sudah diunggah di tab PDF. (${
          lastError?.message ?? "Tidak ada teks PDF"
        })`,
      },
      { status: 404 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat memproses verifikasi sitasi.",
      },
      { status: 500 }
    );
  }
}

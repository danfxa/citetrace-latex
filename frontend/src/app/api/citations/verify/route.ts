import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { BoundingBox, CandidateMatch } from "@/types/project";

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
// Multi-Layer LRU Caches (0 tokens / 0 API requests on repeat checks)
// ============================================================================

const RESULT_CACHE_MAX = 150;
const RESULT_CACHE_TTL_MS = 30 * 60 * 1000;
const verifyResultCache = new Map<
  string,
  { expiresAt: number; payload: Record<string, unknown>; engine: string }
>();

const SENTENCE_EMBED_CACHE_MAX = 600;
const sentenceEmbeddingCache = new Map<string, number[]>();

const queryExpansionCache = new Map<
  string,
  { translatedClaim: string; keywords: string[] }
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

function getSentenceHash(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 24);
}

function setCachedSentenceEmbedding(hash: string, vec: number[]) {
  if (sentenceEmbeddingCache.size >= SENTENCE_EMBED_CACHE_MAX) {
    const oldest = sentenceEmbeddingCache.keys().next().value;
    if (oldest) sentenceEmbeddingCache.delete(oldest);
  }
  sentenceEmbeddingCache.set(hash, vec);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function truncateForPrompt(text: string, maxChars = 320): string {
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
  if (trimmed.length < 28) return true;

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
// Layer 2: Zero-Cost Local BM25 + Bigram Candidate Pre-Filter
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

function makeBigrams(tokens: string[]): string[] {
  const res: string[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    res.push(`${tokens[i]}_${tokens[i + 1]}`);
  }
  return res;
}

function isLikelyIndonesian(text: string): boolean {
  const hits =
    text
      .toLowerCase()
      .match(
        /\b(?:yang|dan|pada|untuk|dengan|dalam|adalah|sebagai|secara|karena|namun|merupakan|menggunakan|berdasarkan|menunjukkan|penelitian|metode|hasil|data|bahwa|sehingga|terhadap)\b/g
      ) ?? [];
  return hits.length >= 2;
}

function bm25ScoreSentences(queries: string[], sentences: string[]): number[] {
  const validQueries = queries
    .map((q) => {
      const uni = tokenize(q);
      return { unigrams: uni, bigrams: makeBigrams(uni) };
    })
    .filter((q) => q.unigrams.length > 0);

  if (validQueries.length === 0) return sentences.map(() => 0);

  const N = Math.max(sentences.length, 1);
  const docFreq = new Map<string, number>();
  const tokenizedDocs = sentences.map((s) => {
    const uni = tokenize(s);
    const bi = makeBigrams(uni);
    for (const u of Array.from(new Set(uni))) {
      docFreq.set(u, (docFreq.get(u) ?? 0) + 1);
    }
    for (const b of Array.from(new Set(bi))) {
      docFreq.set(b, (docFreq.get(b) ?? 0) + 1);
    }
    return { uni, bi };
  });

  const avgDl =
    tokenizedDocs.reduce((acc, d) => acc + d.uni.length, 0) / N || 1;
  const k1 = 1.2;
  const b = 0.75;

  const idf = (term: string) => {
    const df = docFreq.get(term) ?? 0;
    return Math.log(1 + (N - df + 0.5) / (df + 0.5));
  };

  return tokenizedDocs.map(({ uni, bi }) => {
    if (uni.length === 0) return 0;
    const uniCounts = new Map<string, number>();
    for (const t of uni) uniCounts.set(t, (uniCounts.get(t) ?? 0) + 1);
    const biSet = new Set(bi);

    let bestScore = 0;
    for (const q of validQueries) {
      let score = 0;
      let maxPossible = 0;
      const dlNorm = 1 - b + b * (uni.length / avgDl);

      for (const t of Array.from(new Set(q.unigrams))) {
        const termIdf = idf(t);
        maxPossible += termIdf;
        const tf = uniCounts.get(t) ?? 0;
        if (tf > 0) {
          score += termIdf * ((tf * (k1 + 1)) / (tf + k1 * dlNorm));
        }
      }
      let bigramBonus = 0;
      for (const bg of Array.from(new Set(q.bigrams))) {
        if (biSet.has(bg)) {
          bigramBonus += idf(bg) * 0.45;
        }
      }
      const normalized =
        maxPossible > 0
          ? clamp01((score + bigramBonus) / (maxPossible * 1.4))
          : 0;
      if (normalized > bestScore) bestScore = normalized;
    }
    return bestScore;
  });
}

// ============================================================================
// Layer 3: Flash-First Zero-Embedding Verifier (Primary)
// ============================================================================

async function callGeminiFlashJson<T>(
  prompt: string,
  apiKey: string,
  maxOutputTokens = 420
): Promise<{ data: T; modelUsed: string } | null> {
  const preferred =
    process.env.GEMINI_LLM_MODEL?.trim() || "gemini-2.5-flash-lite";
  const models = Array.from(
    new Set([
      preferred,
      "gemini-2.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-2.0-flash-lite",
      "gemini-2.0-flash",
    ])
  );

  for (const model of models) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(14000),
      });

      if (!res.ok) continue;

      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!rawText) continue;

      const cleaned = rawText
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      const parsed = JSON.parse(cleaned) as T;
      return { data: parsed, modelUsed: model };
    } catch {
      // Try next Flash model
    }
  }
  return null;
}

async function expandCrossLingualQuery(
  cleanedQuery: string,
  targetLang: "English" | "Indonesian",
  apiKey: string
): Promise<{ translatedClaim: string; keywords: string[] } | null> {
  const cacheKey = `${targetLang}:${cleanedQuery.toLowerCase()}`;
  const cached = queryExpansionCache.get(cacheKey);
  if (cached) return cached;

  const prompt = `Translate this academic claim to ${targetLang} and extract 6-8 search keywords as JSON {"t":"...","k":["..."]}.\nClaim: ${truncateForPrompt(cleanedQuery, 350)}`;

  const res = await callGeminiFlashJson<{ t?: string; k?: string[] }>(
    prompt,
    apiKey,
    180
  );
  if (!res?.data?.t) return null;

  const expanded = {
    translatedClaim: String(res.data.t).trim(),
    keywords: Array.isArray(res.data.k)
      ? res.data.k.map(String).slice(0, 10)
      : [],
  };

  if (queryExpansionCache.size >= 100) {
    const oldest = queryExpansionCache.keys().next().value;
    if (oldest) queryExpansionCache.delete(oldest);
  }
  queryExpansionCache.set(cacheKey, expanded);
  return expanded;
}

interface VerifiedCandidateJudgment {
  index: number;
  score: number;
  verdict: "strong" | "partial" | "weak";
  reason: string;
}

async function rerankAndVerifyWithFlash(
  draftClaim: string,
  candidates: Array<{ idx: number; page: number; text: string }>,
  topK: number,
  apiKey: string
): Promise<{
  judgments: VerifiedCandidateJudgment[];
  modelUsed: string;
} | null> {
  const listText = candidates
    .map((c, pos) => `[${pos}] p.${c.page}: ${truncateForPrompt(c.text, 320)}`)
    .join("\n");

  const prompt = `Strict academic citation verifier. Match the manuscript claim against candidate PDF passages.
Claim: ${truncateForPrompt(draftClaim, 400)}

Passages:
${listText}

Score honestly by FACTUAL ENTAILMENT (not shared keywords!):
0.80-0.98 "strong": directly states/paraphrases the claim.
0.50-0.79 "partial": partially supports or related evidence.
0.20-0.49 "weak": same broad topic only, does not state claim.
0.00-0.19 "weak": unrelated or bibliography entry.

Return JSON with ONLY the best ${Math.min(topK, candidates.length)} passages sorted best-first:
{"results":[{"index":0,"score":0.85,"verdict":"strong","reason":"1 kalimat singkat Bahasa Indonesia"}]}`;

  const res = await callGeminiFlashJson<{
    results?: Array<{
      index: number;
      score: number;
      verdict?: string;
      reason?: string;
    }>;
  }>(prompt, apiKey, 420);

  if (!res?.data?.results || !Array.isArray(res.data.results)) return null;

  const seen = new Set<number>();
  const judgments: VerifiedCandidateJudgment[] = [];
  for (const r of res.data.results) {
    if (
      typeof r.index !== "number" ||
      r.index < 0 ||
      r.index >= candidates.length ||
      typeof r.score !== "number" ||
      seen.has(r.index)
    ) {
      continue;
    }
    seen.add(r.index);
    const score = clamp01(r.score);
    const verdict: "strong" | "partial" | "weak" =
      score >= 0.75 ? "strong" : score >= 0.45 ? "partial" : "weak";
    judgments.push({
      index: r.index,
      score,
      verdict,
      reason: String(r.reason ?? "").trim(),
    });
  }

  return judgments.length > 0
    ? { judgments, modelUsed: res.modelUsed }
    : null;
}

// ============================================================================
// Layer 4: Ultra-Frugal Per-Sentence Cached Embedding Fallback (ONLY if Flash fails)
// ============================================================================

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function calibrateEmbeddingCosine(rawCosine: number): number {
  return clamp01((rawCosine - 0.5) / 0.42);
}

async function embedCompactFallback(
  query: string,
  candidateTexts: string[],
  apiKey: string
): Promise<{ scores: number[]; modelUsed: string }> {
  const modelName =
    process.env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-001";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`;

  // Reuse cached per-sentence vectors so we ONLY embed uncached sentences
  const hashes = candidateTexts.map((t) => getSentenceHash(t));
  const missingPositions: number[] = [];
  const docVectors: Array<number[] | null> = hashes.map((h, i) => {
    const cached = sentenceEmbeddingCache.get(h);
    if (cached) return cached;
    missingPositions.push(i);
    return null;
  });

  if (missingPositions.length > 0) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requests: missingPositions.map((pos) => ({
          model: `models/${modelName}`,
          content: {
            parts: [{ text: truncateForPrompt(candidateTexts[pos], 340) }],
          },
          taskType: "RETRIEVAL_DOCUMENT",
          outputDimensionality: 768,
        })),
      }),
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) {
      throw new Error(`Gemini Embedding fallback HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      embeddings?: Array<{ values: number[] }>;
    };
    if (!data.embeddings || data.embeddings.length !== missingPositions.length) {
      throw new Error("Incomplete embedding fallback response.");
    }
    missingPositions.forEach((pos, idx) => {
      const vec = data.embeddings![idx].values;
      docVectors[pos] = vec;
      setCachedSentenceEmbedding(hashes[pos], vec);
    });
  }

  const qRes = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [
        {
          model: `models/${modelName}`,
          content: { parts: [{ text: truncateForPrompt(query, 360) }] },
          taskType: "RETRIEVAL_QUERY",
          outputDimensionality: 768,
        },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!qRes.ok) {
    throw new Error(`Gemini Query Embedding fallback HTTP ${qRes.status}`);
  }
  const qData = (await qRes.json()) as {
    embeddings?: Array<{ values: number[] }>;
  };
  const qVec = qData.embeddings?.[0]?.values;
  if (!qVec) throw new Error("Missing query embedding vector.");

  const scores = docVectors.map((vec) =>
    vec ? calibrateEmbeddingCosine(cosineSimilarity(vec, qVec)) : 0
  );
  return { scores, modelUsed: modelName };
}

function scoreToVerdict(score: number): "strong" | "partial" | "weak" {
  if (score >= 0.75) return "strong";
  if (score >= 0.45) return "partial";
  return "weak";
}

// ============================================================================
// Main Route Handler (Option 1: Flash-First, 0 Embedding Requests Normally)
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

      // Instant Result Cache check (0 API calls & 0 tokens!)
      const resultCacheKey = crypto
        .createHash("sha256")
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

      // Detect language mismatch so we ONLY spend a translation call when genuinely cross-lingual
      const queryIsIndonesian = isLikelyIndonesian(cleanedQuery);
      const pdfSampleText = sentences
        .slice(0, 12)
        .map((s) => s.text)
        .join(" ");
      const pdfIsIndonesian = isLikelyIndonesian(pdfSampleText);
      const isCrossLingual = queryIsIndonesian !== pdfIsIndonesian;

      let translatedQuery: string | null = null;
      let expandedKeywords: string[] = [];
      if (geminiKey && isCrossLingual) {
        const expanded = await expandCrossLingualQuery(
          cleanedQuery,
          pdfIsIndonesian ? "Indonesian" : "English",
          geminiKey
        );
        if (expanded) {
          translatedQuery = expanded.translatedClaim;
          expandedKeywords = expanded.keywords;
        }
      }

      // Stage 1: Zero-cost local BM25 + Bigram retrieval over clean body sentences
      const searchQueries = [
        cleanedQuery,
        ...(translatedQuery ? [translatedQuery] : []),
        ...(expandedKeywords.length > 0 ? [expandedKeywords.join(" ")] : []),
      ];
      const lexicalScores = bm25ScoreSentences(
        searchQueries,
        sentences.map((s) => s.text)
      );

      let rankedItems: Array<{
        idx: number;
        score: number;
        verdict: "strong" | "partial" | "weak";
        reason?: string;
      }> = lexicalScores
        .map((score, idx) => ({
          idx,
          score,
          verdict: scoreToVerdict(score),
        }))
        .sort((a, b) => b.score - a.score);

      let engineUsed = "bm25-local";
      let geminiWarning: string | undefined;

      if (geminiKey && sentences.length > 0) {
        // Stage 2 (PRIMARY): Single-shot Gemini Flash-Lite / Flash rerank on Top 12 (0 embedding requests!)
        const FLASH_POOL_SIZE = 12;
        const flashPool = rankedItems.slice(
          0,
          Math.min(FLASH_POOL_SIZE, sentences.length)
        );

        const flashResult = await rerankAndVerifyWithFlash(
          cleanedQuery,
          flashPool.map((item) => ({
            idx: item.idx,
            page: sentences[item.idx].page_number,
            text: sentences[item.idx].text,
          })),
          topK,
          geminiKey
        );

        if (flashResult && flashResult.judgments.length > 0) {
          rankedItems = flashResult.judgments
            .map((j) => {
              const orig = flashPool[j.index];
              const finalScore = clamp01(j.score * 0.94 + orig.score * 0.06);
              return {
                idx: orig.idx,
                score: finalScore,
                verdict: j.verdict,
                reason: j.reason || undefined,
              };
            })
            .sort((a, b) => b.score - a.score);
          engineUsed = `flash-direct:${flashResult.modelUsed}`;
        } else {
          // Stage 2 (FALLBACK ONLY if all Flash models failed):
          // Ultra-frugal per-sentence cached Embedding on Top 8 + 1 query
          try {
            const EMBED_FALLBACK_LIMIT = 8;
            const embedPool = rankedItems.slice(
              0,
              Math.min(EMBED_FALLBACK_LIMIT, sentences.length)
            );
            const fallback = await embedCompactFallback(
              translatedQuery ?? cleanedQuery,
              embedPool.map((item) => sentences[item.idx].text),
              geminiKey
            );
            rankedItems = embedPool
              .map((item, pos) => {
                const score = clamp01(
                  fallback.scores[pos] * 0.85 + item.score * 0.15
                );
                return {
                  idx: item.idx,
                  score,
                  verdict: scoreToVerdict(score),
                };
              })
              .sort((a, b) => b.score - a.score);
            engineUsed = `embed-fallback:${fallback.modelUsed}`;
          } catch (err) {
            geminiWarning = err instanceof Error ? err.message : String(err);
          }
        }
      }

      const candidates: CandidateMatch[] = rankedItems
        .slice(0, Math.min(Math.max(1, topK), sentences.length))
        .map((item, rankIdx) => {
          const span = sentences[item.idx];
          return {
            rank: rankIdx + 1,
            similarity_score: +item.score.toFixed(4),
            page_number: span.page_number,
            page_width: span.page_width,
            page_height: span.page_height,
            matched_sentence: span.text,
            union_bbox: span.union_bbox,
            line_bboxes: span.line_bboxes,
            verdict: item.verdict,
            reason: item.reason,
          };
        });

      const responseBody = {
        citation_key: payload.citation_key,
        pdf_filename: payload.pdf_filename ?? "reference.pdf",
        cleaned_query: cleanedQuery,
        best_match: candidates[0],
        alternatives: candidates.slice(1),
        total_sentences_indexed: sentences.length,
        filtered_references_count: filteredCount,
        engine: engineUsed,
        ...(geminiWarning ? { gemini_warning: geminiWarning } : {}),
      };

      // Cache successful AI verifications for instant 0-token repeat clicks
      if (!geminiWarning && candidates.length > 0) {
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

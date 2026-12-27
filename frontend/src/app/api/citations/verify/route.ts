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

// In-memory LRU cache of Gemini embeddings per PDF corpus (max 12 PDFs)
const CORPUS_CACHE_MAX = 12;
const corpusEmbeddingCache = new Map<string, number[][]>();

function getCachedCorpus(key: string): number[][] | null {
  const hit = corpusEmbeddingCache.get(key);
  if (!hit) return null;
  corpusEmbeddingCache.delete(key);
  corpusEmbeddingCache.set(key, hit);
  return hit;
}

function setCachedCorpus(key: string, embeddings: number[][]) {
  if (corpusEmbeddingCache.size >= CORPUS_CACHE_MAX) {
    const oldest = corpusEmbeddingCache.keys().next().value;
    if (oldest) corpusEmbeddingCache.delete(oldest);
  }
  corpusEmbeddingCache.set(key, embeddings);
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

async function batchEmbedGemini(
  texts: string[],
  apiKey: string,
  modelName: string,
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"
): Promise<number[][]> {
  const BATCH_SIZE = 100;
  const batches: string[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    batches.push(texts.slice(i, i + BATCH_SIZE));
  }

  const results = await Promise.all(
    batches.map(async (chunk) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requests: chunk.map((text) => ({
            model: `models/${modelName}`,
            content: { parts: [{ text }] },
            taskType,
          })),
        }),
        signal: AbortSignal.timeout(25000),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => res.statusText);
        throw new Error(`Gemini Embedding API (${res.status}): ${errBody.slice(0, 300)}`);
      }

      const data = (await res.json()) as {
        embeddings?: Array<{ values: number[] }>;
      };
      if (!data.embeddings || data.embeddings.length !== chunk.length) {
        throw new Error("Gemini Embedding API returned incomplete embeddings.");
      }
      return data.embeddings.map((e) => e.values);
    })
  );

  return results.flat();
}

async function embedWithGeminiFallback(
  texts: string[],
  apiKey: string,
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"
): Promise<{ embeddings: number[][]; modelUsed: string }> {
  const preferred =
    process.env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-001";
  const candidates = Array.from(
    new Set([preferred, "gemini-embedding-001", "text-embedding-004"])
  );

  let lastErr: Error | null = null;
  for (const modelName of candidates) {
    try {
      const embeddings = await batchEmbedGemini(texts, apiKey, modelName, taskType);
      return { embeddings, modelUsed: modelName };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastErr ?? new Error("Gemini Embedding gagal dijalankan.");
}

// Fast lexical TF-IDF + bigram cosine fallback if GEMINI_API_KEY is not configured yet
const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "are", "was",
  "were", "have", "has", "had", "not", "but", "can", "will", "their", "they",
  "yang", "dan", "dari", "pada", "untuk", "dengan", "dalam", "adalah", "ini", "itu",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function lexicalScoreSentences(query: string, sentences: string[]): number[] {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return sentences.map(() => 0);

  const docFreq = new Map<string, number>();
  const tokenizedDocs = sentences.map((s) => {
    const toks = tokenize(s);
    for (const unique of Array.from(new Set(toks))) {
      docFreq.set(unique, (docFreq.get(unique) ?? 0) + 1);
    }
    return toks;
  });

  const N = Math.max(sentences.length, 1);
  const idf = (t: string) => Math.log(1 + N / (1 + (docFreq.get(t) ?? 0)));

  const qVec = new Map<string, number>();
  for (const t of qTokens) {
    qVec.set(t, (qVec.get(t) ?? 0) + idf(t));
  }
  let qNorm = 0;
  for (const v of Array.from(qVec.values())) qNorm += v * v;
  qNorm = Math.sqrt(qNorm) || 1;

  return tokenizedDocs.map((toks) => {
    if (toks.length === 0) return 0;
    const dVec = new Map<string, number>();
    for (const t of toks) {
      dVec.set(t, (dVec.get(t) ?? 0) + idf(t));
    }
    let dot = 0;
    let dNorm = 0;
    for (const [t, v] of Array.from(dVec.entries())) {
      dNorm += v * v;
      const qv = qVec.get(t);
      if (qv) dot += v * qv;
    }
    return dot / (qNorm * (Math.sqrt(dNorm) || 1));
  });
}

function buildCandidates(
  sentences: ClientSentenceSpan[],
  scores: number[],
  topK: number
): CandidateMatch[] {
  const ranked = scores
    .map((score, idx) => ({ score, idx }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(Math.max(1, topK), sentences.length));

  return ranked.map((item, rankIdx) => {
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
    };
  });
}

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

    // Primary Cloud Path: 2-Stage Hybrid Retrieval (Local TF-IDF Pre-Filter -> Gemini Embedding Top-18 Rerank)
    // Slashes Gemini Free-Tier RPM/RPD consumption by 80-95% (max 19 requests/click instead of 80-400)
    if (Array.isArray(payload.sentences) && payload.sentences.length > 0) {
      const sentences = payload.sentences.slice(0, 600);
      const geminiKey =
        process.env.GEMINI_API_KEY?.trim() ||
        process.env.GOOGLE_API_KEY?.trim();

      // Stage 1: Instant local TF-IDF scoring across all extracted sentences (0 API quota used)
      const lexicalScores = lexicalScoreSentences(
        cleanedQuery,
        sentences.map((s) => s.text)
      );

      let finalScores: number[] = lexicalScores;
      let engineUsed = "lexical-fallback";
      let geminiWarning: string | undefined;

      if (geminiKey) {
        try {
          // Select only top 18 lexical candidates for Gemini semantic reranking (<= 19 total RPM/RPD!)
          const RERANK_LIMIT = 18;
          const candidateIndices = lexicalScores
            .map((score, idx) => ({ score, idx }))
            .sort((a, b) => b.score - a.score)
            .slice(0, Math.min(RERANK_LIMIT, sentences.length))
            .map((item) => item.idx);

          const candidateKey = crypto
            .createHash("sha256")
            .update(payload.pdf_filename ?? "")
            .update(":")
            .update(candidateIndices.map((i) => sentences[i].text.slice(0, 40)).join("|"))
            .digest("hex");

          let candidateEmbeddings = getCachedCorpus(candidateKey);
          let modelUsed =
            process.env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-001";

          if (!candidateEmbeddings) {
            const embedded = await embedWithGeminiFallback(
              candidateIndices.map((i) => sentences[i].text),
              geminiKey,
              "RETRIEVAL_DOCUMENT"
            );
            candidateEmbeddings = embedded.embeddings;
            modelUsed = embedded.modelUsed;
            setCachedCorpus(candidateKey, candidateEmbeddings);
          }

          const queryRes = await embedWithGeminiFallback(
            [cleanedQuery],
            geminiKey,
            "RETRIEVAL_QUERY"
          );
          const queryVec = queryRes.embeddings[0];

          // Build score array with Gemini semantic cosine scores for the reranked candidates
          finalScores = sentences.map(() => -1);
          candidateIndices.forEach((origIdx, pos) => {
            finalScores[origIdx] = cosineSimilarity(
              candidateEmbeddings![pos],
              queryVec
            );
          });
          engineUsed = `gemini-hybrid:${modelUsed}`;
        } catch (err) {
          // Graceful fallback to lexical scorer if Gemini API quota/key fails
          geminiWarning = err instanceof Error ? err.message : String(err);
          finalScores = lexicalScores;
          engineUsed = "lexical-fallback";
        }
      }

      const candidates = buildCandidates(sentences, finalScores, topK);

      return NextResponse.json(
        {
          citation_key: payload.citation_key,
          pdf_filename: payload.pdf_filename ?? "reference.pdf",
          cleaned_query: cleanedQuery,
          best_match: candidates[0],
          alternatives: candidates.slice(1),
          total_sentences_indexed: sentences.length,
          engine: engineUsed,
          ...(geminiWarning ? { gemini_warning: geminiWarning } : {}),
        },
        {
          status: 200,
          headers: { "X-Embedding-Engine": engineUsed },
        }
      );
    }

    // In cloud mode (Netlify/Vercel), never try to call localhost:8000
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

    // Secondary Path: Local Python FastAPI backend (if running locally without client sentences)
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

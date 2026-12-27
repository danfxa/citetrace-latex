import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 30;

interface ParaphrasePayload {
  selected_text: string;
  citation_key?: string | null;
  pdf_filename?: string | null;
  language?: "id" | "en";
  style?: "formal" | "concise";
}

function sanitizeCitationKey(raw?: string | null, fallbackName?: string | null): string {
  const base = (raw || "").trim() || (fallbackName || "").replace(/\.pdf$/i, "").trim();
  const cleaned = base
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9_:-]/g, "");
  return cleaned || "ref";
}

function escapeLatexSpecialChars(text: string): string {
  // Escape bare %, &, #, _ outside already-escaped sequences or inline math
  return text
    .replace(/(?<!\\)%/g, "\\%")
    .replace(/(?<!\\)&/g, "\\&")
    .replace(/(?<!\\)#/g, "\\#")
    .replace(/\s+/g, " ")
    .trim();
}

function attachCitationToSentence(paraphrase: string, citationKey: string): string {
  const clean = paraphrase
    .replace(/\\cite[a-z]*\*?(?:\[[^\]]*\])*\{[^}]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!clean) return `\\cite{${citationKey}}`;

  // Insert \cite{key} right before the final sentence punctuation (academic LaTeX convention)
  const trailingPunct = /([.!?]+)$/.exec(clean);
  if (trailingPunct) {
    const body = clean.slice(0, -trailingPunct[1].length).trimEnd();
    return `${body} \\cite{${citationKey}}${trailingPunct[1]}`;
  }
  return `${clean} \\cite{${citationKey}}.`;
}

async function callGeminiParaphrase(
  selectedText: string,
  language: "id" | "en",
  style: "formal" | "concise",
  apiKey: string
): Promise<{ paraphrase: string; modelUsed: string }> {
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

  const targetLangLabel =
    language === "en" ? "academic English" : "Bahasa Indonesia akademik baku";
  const styleHint =
    style === "concise"
      ? "Ringkas dalam 1-2 kalimat padat tanpa mengurangi makna inti."
      : "Tulis dalam gaya penulisan ilmiah/jurnal yang mengalir alami dan bebas plagiarisme.";

  const clipped = selectedText.slice(0, 1800).replace(/\s+/g, " ").trim();

  const prompt = `You are an expert academic writer helping paraphrase an excerpt from a research PDF for a LaTeX manuscript.

Source excerpt:
"""${clipped}"""

Rules:
1. Paraphrase faithfully into ${targetLangLabel}.
2. ${styleHint}
3. Preserve all factual findings, numbers, and technical terms accurately; do NOT invent facts not in the excerpt.
4. Do NOT include any citation command (\\cite{...}), author-year brackets, or quotation marks—citation will be appended automatically.
5. Return strict JSON: {"paraphrase":"..."}`;

  let lastErr: Error | null = null;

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
            temperature: 0.35,
            maxOutputTokens: 380,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(16000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        lastErr = new Error(`Gemini (${res.status}): ${errText.slice(0, 200)}`);
        continue;
      }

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
      const parsed = JSON.parse(cleaned) as { paraphrase?: string };
      if (parsed.paraphrase && parsed.paraphrase.trim()) {
        return { paraphrase: parsed.paraphrase.trim(), modelUsed: model };
      }
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error("Gagal memproses parafrase dengan Gemini AI.");
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ParaphrasePayload;
    const selectedText = (body.selected_text ?? "").replace(/\s+/g, " ").trim();

    if (selectedText.length < 10) {
      return NextResponse.json(
        { error: "Pilih minimal 1 kalimat atau frasa dari PDF untuk diparafrase." },
        { status: 400 }
      );
    }

    const apiKey =
      process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "GEMINI_API_KEY belum dikonfigurasi di server. Tambahkan GEMINI_API_KEY untuk menggunakan fitur Parafrase AI.",
        },
        { status: 500 }
      );
    }

    const language: "id" | "en" = body.language === "en" ? "en" : "id";
    const style: "formal" | "concise" =
      body.style === "concise" ? "concise" : "formal";
    const citationKey = sanitizeCitationKey(body.citation_key, body.pdf_filename);

    const { paraphrase, modelUsed } = await callGeminiParaphrase(
      selectedText,
      language,
      style,
      apiKey
    );

    const escaped = escapeLatexSpecialChars(paraphrase);
    const latexText = attachCitationToSentence(escaped, citationKey);

    return NextResponse.json({
      ok: true,
      paraphrase: escaped,
      citation_key: citationKey,
      latex_text: latexText,
      language,
      model: modelUsed,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat membuat parafrase.",
      },
      { status: 500 }
    );
  }
}

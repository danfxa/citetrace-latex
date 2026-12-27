// Shared Gemini Flash caller with automatic live model discovery (never breaks on retired 404 models)

interface CachedModels {
  expiresAt: number;
  models: string[];
}

let discoveredModelsCache: CachedModels | null = null;
const MODEL_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

const FALLBACK_FLASH_MODELS = [
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
  "gemini-3.8-flash",
  "gemini-3.0-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
];

function scoreModelPriority(modelId: string): number {
  const lower = modelId.toLowerCase();
  // Exclude non-text / specialized models
  if (
    /(?:embedding|imagen|veo|tts|audio|live|robotics|computer-use|vision|aqa|bisociat|learnlm|gemma)/i.test(
      lower
    )
  ) {
    return -1;
  }
  if (!lower.startsWith("gemini-")) return -1;

  // Prefer fast, high-quota Flash-Lite and Flash models
  let score = 0;
  if (lower.includes("flash-lite")) score += 300;
  else if (lower.includes("flash")) score += 250;
  else if (lower.includes("pro")) score += 50;
  else return -1;

  // Extract version number (e.g., gemini-3.8-flash -> 3.8, gemini-2.5-flash -> 2.5)
  const verMatch = /gemini-(\d+(?:\.\d+)?)/.exec(lower);
  if (verMatch) {
    score += parseFloat(verMatch[1]) * 20;
  }
  if (lower.includes("latest")) score += 40;
  if (lower.includes("preview") || lower.includes("exp")) score -= 25;
  return score;
}

export async function getAvailableFlashModels(apiKey: string): Promise<string[]> {
  const preferred = process.env.GEMINI_LLM_MODEL?.trim();

  if (discoveredModelsCache && Date.now() < discoveredModelsCache.expiresAt) {
    return preferred
      ? Array.from(new Set([preferred, ...discoveredModelsCache.models]))
      : discoveredModelsCache.models;
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
        apiKey
      )}&pageSize=100`,
      { signal: AbortSignal.timeout(8000) }
    );

    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{
          name?: string;
          supportedGenerationMethods?: string[];
        }>;
      };

      const ranked = (data.models ?? [])
        .filter((m) =>
          (m.supportedGenerationMethods ?? []).includes("generateContent")
        )
        .map((m) => String(m.name ?? "").replace(/^models\//, ""))
        .map((id) => ({ id, prio: scoreModelPriority(id) }))
        .filter((item) => item.prio > 0)
        .sort((a, b) => b.prio - a.prio)
        .map((item) => item.id);

      if (ranked.length > 0) {
        const merged = Array.from(new Set([...ranked.slice(0, 6), ...FALLBACK_FLASH_MODELS]));
        discoveredModelsCache = {
          expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
          models: merged,
        };
        return preferred ? Array.from(new Set([preferred, ...merged])) : merged;
      }
    }
  } catch {
    // Fall back to curated static defaults
  }

  return preferred
    ? Array.from(new Set([preferred, ...FALLBACK_FLASH_MODELS]))
    : FALLBACK_FLASH_MODELS;
}

function extractJsonObject<T>(rawText: string): T | null {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Try extracting the outermost {...} block if extra prose wrapped the JSON
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function callGeminiFlashJson<T>(params: {
  prompt: string;
  apiKey: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}): Promise<{ data: T; modelUsed: string }> {
  const {
    prompt,
    apiKey,
    temperature = 0,
    maxOutputTokens = 1024,
    timeoutMs = 18000,
  } = params;

  const models = await getAvailableFlashModels(apiKey);
  const errors: string[] = [];

  for (const model of models.slice(0, 5)) {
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
            temperature,
            maxOutputTokens,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => res.statusText);
        errors.push(`${model} (${res.status}): ${errBody.slice(0, 140)}`);
        continue;
      }

      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const rawText = parts
        .map((p) => p.text ?? "")
        .join("")
        .trim();
      if (!rawText) {
        errors.push(`${model}: respons kosong`);
        continue;
      }

      const parsed = extractJsonObject<T>(rawText);
      if (parsed !== null) {
        return { data: parsed, modelUsed: model };
      }
      errors.push(`${model}: format JSON tidak valid`);
    } catch (err) {
      errors.push(
        `${model}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  throw new Error(
    `Gemini AI gagal pada semua model yang dicoba: ${errors.slice(0, 3).join(" | ")}`
  );
}

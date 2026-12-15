import { NextRequest, NextResponse } from "next/server";

const PYTHON_ENDPOINTS = [
  process.env.NLP_API_URL,
  "http://127.0.0.1:8000",
  "http://localhost:8000",
].filter(Boolean) as string[];

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();

    for (const baseUrl of PYTHON_ENDPOINTS) {
      try {
        const res = await fetch(`${baseUrl}/api/references/map-batch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        });
        const data = await res.json().catch(() => null);
        return NextResponse.json(data ?? {}, { status: res.status });
      } catch {
        // Try next endpoint
      }
    }

    return NextResponse.json(
      { error: "Backend Python NLP tidak merespons." },
      { status: 503 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan pada pemetaan batch referensi.",
      },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";

const PYTHON_ENDPOINTS = [
  process.env.NLP_API_URL,
  "http://127.0.0.1:8000",
  "http://localhost:8000",
].filter(Boolean) as string[];

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();

    for (const baseUrl of PYTHON_ENDPOINTS) {
      try {
        const url = `${baseUrl}/api/references/map`;
        const res = await fetch(url, {
          method: "POST",
          body: formData,
          signal: AbortSignal.timeout(10000),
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
            : "Terjadi kesalahan pada pemetaan referensi.",
      },
      { status: 500 }
    );
  }
}

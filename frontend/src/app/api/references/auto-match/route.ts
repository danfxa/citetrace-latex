import { NextRequest, NextResponse } from "next/server";

const PYTHON_ENDPOINTS = [
  process.env.NLP_API_URL,
  "http://127.0.0.1:8000",
  "http://localhost:8000",
].filter(Boolean) as string[];

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();

    let lastError: Error | null = null;
    for (const baseUrl of PYTHON_ENDPOINTS) {
      try {
        const url = `${baseUrl}/api/references/auto-match`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(30000),
        });

        const data = await res.json().catch(() => null);
        return NextResponse.json(data ?? {}, { status: res.status });
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }

    return NextResponse.json(
      {
        pdf_to_key: {},
        error: `Engine AI Python NLP di port 8000 tidak merespons: ${
          lastError?.message ?? "Koneksi terputus"
        }.`,
      },
      { status: 503 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        pdf_to_key: {},
        error:
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan pada auto-match referensi.",
      },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { attachSessionCookie, registerUser } from "@/lib/authStore";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      name?: string;
      email?: string;
      password?: string;
    };

    const user = await registerUser({
      name: body.name ?? "",
      email: body.email ?? "",
      password: body.password ?? "",
    });

    const res = NextResponse.json({ ok: true, user });
    attachSessionCookie(res, user);
    return res;
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal membuat akun baru.",
      },
      { status: 400 }
    );
  }
}

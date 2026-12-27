import { NextRequest, NextResponse } from "next/server";
import { attachSessionCookie, loginUser } from "@/lib/authStore";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      email?: string;
      password?: string;
    };

    const user = await loginUser({
      email: body.email ?? "",
      password: body.password ?? "",
    });

    const res = NextResponse.json({ ok: true, user });
    attachSessionCookie(res, user);
    return res;
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Email atau password salah.",
      },
      { status: 401 }
    );
  }
}

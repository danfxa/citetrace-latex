import { NextRequest, NextResponse } from "next/server";
import {
  getSessionUserFromRequest,
  isSupabaseAuthEnabled,
} from "@/lib/authStore";

export async function GET(req: NextRequest) {
  const user = getSessionUserFromRequest(req);
  return NextResponse.json({
    authenticated: Boolean(user),
    user,
    authMode: isSupabaseAuthEnabled() ? "supabase" : "local",
  });
}

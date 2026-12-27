import crypto from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { AuthUser } from "@/types/project";

export const SESSION_COOKIE_NAME = "citetrace_session";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

const AUTH_DIR = path.join(process.cwd(), ".workspace_data", "auth");
const LOCAL_USERS_FILE = path.join(AUTH_DIR, "users.json");

interface LocalUserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: string;
}

function getSupabaseAuthConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
    .replace(/\/+$/, "")
    .replace(/\/rest\/v1$/i, "");
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return { url, anonKey, serviceKey };
}

export function isSupabaseAuthEnabled(): boolean {
  const { url, anonKey, serviceKey } = getSupabaseAuthConfig();
  return Boolean(url && (anonKey || serviceKey));
}

function getSessionSecret(): string {
  return (
    process.env.AUTH_SESSION_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "citetrace-local-dev-session-secret-v1"
  );
}

// ============================================================================
// Stateless HMAC-SHA256 Signed Session Cookie Helpers
// ============================================================================

export function signSessionToken(user: AuthUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      id: user.id,
      email: user.email,
      name: user.name,
      exp: Date.now() + SESSION_MAX_AGE_SEC * 1000,
    }),
    "utf-8"
  ).toString("base64url");

  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");

  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): AuthUser | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf-8")
    ) as AuthUser & { exp?: number };
    if (!decoded.id || !decoded.email) return null;
    if (decoded.exp && decoded.exp < Date.now()) return null;
    return {
      id: decoded.id,
      email: decoded.email,
      name: decoded.name || decoded.email.split("@")[0],
    };
  } catch {
    return null;
  }
}

export function getSessionUserFromRequest(req: NextRequest): AuthUser | null {
  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(cookieVal);
}

export function attachSessionCookie(res: NextResponse, user: AuthUser): void {
  const token = signSessionToken(user);
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

// ============================================================================
// Local File-Based User Store Fallback (for localhost without Supabase)
// ============================================================================

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  const a = Buffer.from(derived, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function readLocalUsers(): Promise<LocalUserRecord[]> {
  try {
    const raw = await readFile(LOCAL_USERS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalUserRecord[]) : [];
  } catch {
    return [];
  }
}

async function writeLocalUsers(users: LocalUserRecord[]): Promise<void> {
  await mkdir(AUTH_DIR, { recursive: true });
  await writeFile(LOCAL_USERS_FILE, JSON.stringify(users, null, 2), "utf-8");
}

// ============================================================================
// Register & Login (Supabase Auth GoTrue + Automatic Local Fallback)
// ============================================================================

function buildAuthHeaders(apiKey: string): Record<string, string> {
  const isLegacyJwt = apiKey.startsWith("eyJ");
  return {
    apikey: apiKey,
    "Content-Type": "application/json",
    ...(isLegacyJwt ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

export async function registerUser(params: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthUser> {
  const email = params.email.trim().toLowerCase();
  const name = params.name.trim() || email.split("@")[0];
  const password = params.password;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Format email tidak valid.");
  }
  if (password.length < 6) {
    throw new Error("Password minimal 6 karakter.");
  }

  if (isSupabaseAuthEnabled()) {
    const { url, anonKey, serviceKey } = getSupabaseAuthConfig();

    // 1. Prefer Admin Create User with email_confirm: true (bypasses Supabase Free 2 emails/hr limit!)
    if (serviceKey) {
      const adminRes = await fetch(`${url}/auth/v1/admin/users`, {
        method: "POST",
        headers: buildAuthHeaders(serviceKey),
        body: JSON.stringify({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: name },
        }),
        cache: "no-store",
      });

      const adminData = (await adminRes.json().catch(() => null)) as
        | {
            id?: string;
            email?: string;
            msg?: string;
            message?: string;
            error_description?: string;
          }
        | null;

      if (adminRes.ok && adminData?.id) {
        return {
          id: adminData.id,
          email: adminData.email || email,
          name,
        };
      }

      const errMsg =
        adminData?.msg || adminData?.message || adminData?.error_description || "";
      if (/already been registered|already exists|duplicate/i.test(errMsg)) {
        throw new Error(
          "Email ini sudah terdaftar. Silakan masuk (Login) dengan akun Anda."
        );
      }
      // Otherwise fall through to standard /auth/v1/signup below
    }

    // 2. Fallback: Standard GoTrue /auth/v1/signup
    const key = anonKey || serviceKey!;
    const signupRes = await fetch(`${url}/auth/v1/signup`, {
      method: "POST",
      headers: buildAuthHeaders(key),
      body: JSON.stringify({
        email,
        password,
        data: { full_name: name },
      }),
      cache: "no-store",
    });

    const signupData = (await signupRes.json().catch(() => null)) as
      | {
          id?: string;
          email?: string;
          user?: { id?: string; email?: string };
          msg?: string;
          message?: string;
          error_description?: string;
        }
      | null;

    const createdId = signupData?.user?.id || signupData?.id;
    if (!signupRes.ok || !createdId) {
      const msg =
        signupData?.msg ||
        signupData?.message ||
        signupData?.error_description ||
        "Gagal mendaftarkan akun di Supabase.";
      if (/already registered|already exists/i.test(msg)) {
        throw new Error("Email ini sudah terdaftar. Silakan login.");
      }
      throw new Error(msg);
    }

    return {
      id: createdId,
      email: signupData?.user?.email || signupData?.email || email,
      name,
    };
  }

  // Local mode fallback
  const users = await readLocalUsers();
  if (users.some((u) => u.email.toLowerCase() === email)) {
    throw new Error("Email ini sudah terdaftar. Silakan login.");
  }

  const record: LocalUserRecord = {
    id: crypto.randomUUID(),
    email,
    name,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  users.push(record);
  await writeLocalUsers(users);

  return {
    id: record.id,
    email: record.email,
    name: record.name,
  };
}

export async function loginUser(params: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const email = params.email.trim().toLowerCase();
  const password = params.password;

  if (!email || !password) {
    throw new Error("Email dan password wajib diisi.");
  }

  if (isSupabaseAuthEnabled()) {
    const { url, anonKey, serviceKey } = getSupabaseAuthConfig();
    const key = anonKey || serviceKey!;

    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: buildAuthHeaders(key),
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });

    const data = (await res.json().catch(() => null)) as
      | {
          user?: {
            id: string;
            email?: string;
            user_metadata?: { full_name?: string; name?: string };
          };
          error_description?: string;
          msg?: string;
          message?: string;
        }
      | null;

    if (!res.ok || !data?.user?.id) {
      const msg =
        data?.error_description || data?.msg || data?.message || "";
      if (/invalid login credentials/i.test(msg)) {
        throw new Error("Email atau password salah. Periksa kembali akun Anda.");
      }
      if (/email not confirmed/i.test(msg)) {
        throw new Error(
          "Email belum dikonfirmasi. Silakan cek inbox email Anda atau daftar ulang."
        );
      }
      throw new Error(msg || "Gagal masuk ke akun.");
    }

    const meta = data.user.user_metadata;
    return {
      id: data.user.id,
      email: data.user.email || email,
      name: meta?.full_name || meta?.name || email.split("@")[0],
    };
  }

  // Local mode fallback
  const users = await readLocalUsers();
  const found = users.find((u) => u.email.toLowerCase() === email);
  if (!found || !verifyPassword(password, found.passwordHash)) {
    throw new Error("Email atau password salah.");
  }

  return {
    id: found.id,
    email: found.email,
    name: found.name,
  };
}

"use client";

import React, { useState } from "react";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Loader2,
  Mail,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
  Users,
} from "lucide-react";
import { AuthUser, ThemeMode } from "@/types/project";

interface AuthScreenProps {
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
  onAuthenticated: (user: AuthUser) => void;
}

export default function AuthScreen({
  theme,
  onChangeTheme,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isDark = theme === "soft-dark";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      const endpoint =
        mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login"
          ? { email: email.trim(), password }
          : { name: name.trim(), email: email.trim(), password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        user?: AuthUser;
        error?: string;
      };

      if (!res.ok || !data.user) {
        setErrorMsg(
          data.error ||
            (mode === "login"
              ? "Gagal masuk. Periksa kembali email dan kata sandi Anda."
              : "Gagal membuat akun baru.")
        );
        return;
      }

      onAuthenticated(data.user);
    } catch {
      setErrorMsg("Tidak dapat terhubung ke server autentikasi.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className={`min-h-screen w-full flex flex-col transition-colors ${
        isDark
          ? "bg-[#14191f] text-[#e6edf3]"
          : "bg-[#f5f3ec] text-[#1f2937]"
      }`}
    >
      {/* Top Bar */}
      <header
        className={`flex items-center justify-between px-6 py-3.5 border-b ${
          isDark
            ? "bg-[#11161c] border-[#232b35]"
            : "bg-[#faf8f3] border-[#d6d1c4]"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#239b56] text-white shadow-sm">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight leading-none">
              <span className="text-[#27b863]">CiteTrace</span>{" "}
              <span className={isDark ? "text-white" : "text-[#1f2937]"}>
                LaTeX
              </span>
            </div>
            <p
              className={`text-[10px] mt-0.5 ${
                isDark ? "text-[#8b96a6]" : "text-[#6b7280]"
              }`}
            >
              AI LaTeX Citation Workspace
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onChangeTheme(isDark ? "warm-light" : "soft-dark")}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
            isDark
              ? "border-[#2c3644] bg-[#1a212a] text-[#c9d1d9] hover:bg-[#222b36]"
              : "border-[#d6d1c4] bg-white text-[#374151] hover:bg-[#ece9df]"
          }`}
        >
          {isDark ? (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400" />
              <span>Mode Terang</span>
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-[#239b56]" />
              <span>Mode Gelap</span>
            </>
          )}
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
          {/* Left Hero / Feature Column */}
          <div className="md:col-span-6 space-y-5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#239b56]/15 border border-[#239b56]/30 px-3 py-1 text-xs font-semibold text-[#27b863]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Ruang Kerja Pribadi &amp; Terisolasi</span>
            </div>

            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              Tulis Naskah LaTeX &amp; Verifikasi Sitasi Lebih Cepat.
            </h1>

            <p
              className={`text-sm leading-relaxed ${
                isDark ? "text-[#9aa5b4]" : "text-[#4b5563]"
              }`}
            >
              Masuk ke akun pribadi Anda untuk mengakses seluruh proyek LaTeX,
              folder referensi PDF, riwayat perubahan, serta proyek kolaborasi
              tim dalam satu dasbor bergaya Overleaf.
            </p>

            <div className="space-y-3 pt-2">
              {[
                {
                  icon: FileText,
                  title: "Proyek Pribadi Tersimpan di Cloud",
                  desc: "Setiap akun hanya melihat proyek miliknya sendiri dan proyek yang dibagikan kepadanya.",
                },
                {
                  icon: BookOpen,
                  title: "AI Cek Sitasi + Sorotan PDF Sumber",
                  desc: "Lacak kalimat parafrasa di naskah Anda langsung ke paragraf asli di PDF referensi.",
                },
                {
                  icon: Users,
                  title: "Kolaborasi dengan Kode Token",
                  desc: "Undang pembimbing atau rekan tim bergabung ke proyek tertentu secara aman.",
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        isDark
                          ? "bg-[#1c2620] text-[#27b863] border border-[#239b56]/25"
                          : "bg-[#e3f4ea] text-[#1d7a46]"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{item.title}</div>
                      <div
                        className={`text-xs mt-0.5 ${
                          isDark ? "text-[#8b96a6]" : "text-[#6b7280]"
                        }`}
                      >
                        {item.desc}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Auth Card */}
          <div className="md:col-span-6">
            <div
              className={`rounded-2xl border p-6 sm:p-7 shadow-xl ${
                isDark
                  ? "bg-[#1a2028] border-[#2a3340]"
                  : "bg-white border-[#d6d1c4]"
              }`}
            >
              {/* Mode Tabs */}
              <div
                className={`grid grid-cols-2 rounded-xl p-1 mb-6 ${
                  isDark ? "bg-[#12171d]" : "bg-[#f1efe7]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg py-2 text-xs font-semibold transition ${
                    mode === "login"
                      ? "bg-[#239b56] text-white shadow-sm"
                      : isDark
                      ? "text-[#9aa5b4] hover:text-white"
                      : "text-[#4b5563] hover:text-[#111827]"
                  }`}
                >
                  Masuk Akun
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg py-2 text-xs font-semibold transition ${
                    mode === "register"
                      ? "bg-[#239b56] text-white shadow-sm"
                      : isDark
                      ? "text-[#9aa5b4] hover:text-white"
                      : "text-[#4b5563] hover:text-[#111827]"
                  }`}
                >
                  Daftar Akun Baru
                </button>
              </div>

              <div className="mb-5">
                <h2 className="text-lg font-bold">
                  {mode === "login"
                    ? "Selamat Datang Kembali"
                    : "Buat Akun CiteTrace"}
                </h2>
                <p
                  className={`text-xs mt-1 ${
                    isDark ? "text-[#8b96a6]" : "text-[#6b7280]"
                  }`}
                >
                  {mode === "login"
                    ? "Masuk dengan email dan kata sandi untuk membuka proyek pribadi Anda."
                    : "Daftar gratis dalam hitungan detik untuk mulai menyimpan proyek LaTeX Anda."}
                </p>
              </div>

              {errorMsg && (
                <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-400">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === "register" && (
                  <div>
                    <label
                      htmlFor="auth-name"
                      className={`block text-xs font-semibold mb-1.5 ${
                        isDark ? "text-[#c9d1d9]" : "text-[#374151]"
                      }`}
                    >
                      Nama Lengkap
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#768390]" />
                      <input
                        id="auth-name"
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Contoh: Muhammad Danang"
                        className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-sm outline-none transition ${
                          isDark
                            ? "bg-[#12171d] border-[#2e3846] text-white placeholder-[#636e7b] focus:border-[#27b863]"
                            : "bg-[#faf8f3] border-[#d6d1c4] text-[#111827] placeholder-[#9ca3af] focus:border-[#239b56]"
                        }`}
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className={`block text-xs font-semibold mb-1.5 ${
                      isDark ? "text-[#c9d1d9]" : "text-[#374151]"
                    }`}
                  >
                    Alamat Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#768390]" />
                    <input
                      id="auth-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nama@email.com"
                      className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-sm outline-none transition ${
                        isDark
                          ? "bg-[#12171d] border-[#2e3846] text-white placeholder-[#636e7b] focus:border-[#27b863]"
                          : "bg-[#faf8f3] border-[#d6d1c4] text-[#111827] placeholder-[#9ca3af] focus:border-[#239b56]"
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className={`block text-xs font-semibold mb-1.5 ${
                      isDark ? "text-[#c9d1d9]" : "text-[#374151]"
                    }`}
                  >
                    Kata Sandi
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#768390]" />
                    <input
                      id="auth-password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={6}
                      autoComplete={
                        mode === "login" ? "current-password" : "new-password"
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimal 6 karakter"
                      className={`w-full rounded-xl border pl-9 pr-10 py-2.5 text-sm outline-none transition ${
                        isDark
                          ? "bg-[#12171d] border-[#2e3846] text-white placeholder-[#636e7b] focus:border-[#27b863]"
                          : "bg-[#faf8f3] border-[#d6d1c4] text-[#111827] placeholder-[#9ca3af] focus:border-[#239b56]"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#768390] hover:text-[#27b863]"
                      aria-label="Tampilkan atau sembunyikan kata sandi"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-[#239b56] hover:bg-[#1e8449] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {mode === "login" ? "Memverifikasi..." : "Mendaftarkan..."}
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {mode === "login"
                          ? "Masuk ke Proyek Saya"
                          : "Buat Akun & Masuk"}
                      </span>
                    </>
                  )}
                </button>
              </form>

              <div
                className={`mt-5 pt-4 border-t text-center text-xs ${
                  isDark
                    ? "border-[#262f3b] text-[#8b96a6]"
                    : "border-[#e5e2d8] text-[#6b7280]"
                }`}
              >
                {mode === "login" ? (
                  <>
                    Belum punya akun?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("register");
                        setErrorMsg(null);
                      }}
                      className="font-semibold text-[#27b863] hover:underline"
                    >
                      Daftar gratis di sini
                    </button>
                  </>
                ) : (
                  <>
                    Sudah memiliki akun?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("login");
                        setErrorMsg(null);
                      }}
                      className="font-semibold text-[#27b863] hover:underline"
                    >
                      Masuk sekarang
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

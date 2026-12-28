"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import AuthScreen from "@/components/AuthScreen";
import ProjectsDashboard from "@/components/ProjectsDashboard";
import WorkspaceLayout from "@/components/WorkspaceLayout";
import { AuthUser, ThemeMode } from "@/types/project";

export default function AppShell() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>("soft-dark");

  // Restore saved theme preference (defaults to Overleaf-like soft-dark)
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("citetrace_theme");
      if (saved === "warm-light" || saved === "soft-dark") {
        setTheme(saved);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem("citetrace_theme", theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  // Verify existing HttpOnly auth cookie session on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as {
            authenticated?: boolean;
            user?: AuthUser | null;
          };
          if (!cancelled && data.authenticated && data.user) {
            setUser(data.user);
            // Restore active project from URL ?project=... or fallback to last opened project in localStorage
            try {
              const params = new URLSearchParams(window.location.search);
              const fromUrl = params.get("project")?.trim();
              const fromStorage = window.localStorage
                .getItem("citetrace_active_project_id")
                ?.trim();
              const restoredId =
                fromUrl ||
                (fromStorage && fromStorage !== "default" ? fromStorage : null);
              if (restoredId) {
                setActiveProjectId(restoredId);
                if (!fromUrl) {
                  const url = new URL(window.location.href);
                  url.searchParams.set("project", restoredId);
                  window.history.replaceState({}, "", url.toString());
                }
              }
            } catch {
              // Ignore
            }
          }
        }
      } catch {
        // Unauthenticated fallback
      } finally {
        if (!cancelled) setIsCheckingAuth(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleAuthenticated = useCallback((loggedInUser: AuthUser) => {
    setUser(loggedInUser);
    setActiveProjectId(null);
    try {
      window.localStorage.setItem("citetrace_user_id", loggedInUser.id);
      window.localStorage.setItem("citetrace_user_name", loggedInUser.name);
      window.localStorage.removeItem("citetrace_active_project_id");
    } catch {
      // Ignore
    }
  }, []);

  const handleOpenProject = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
    try {
      window.localStorage.setItem("citetrace_active_project_id", projectId);
      const url = new URL(window.location.href);
      url.searchParams.set("project", projectId);
      window.history.replaceState({}, "", url.toString());
    } catch {
      // Ignore
    }
  }, []);

  const handleBackToDashboard = useCallback(() => {
    setActiveProjectId(null);
    try {
      window.localStorage.removeItem("citetrace_active_project_id");
      const url = new URL(window.location.href);
      url.searchParams.delete("project");
      window.history.replaceState({}, "", url.toString());
    } catch {
      // Ignore
    }
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore network errors on logout
    }
    setUser(null);
    setActiveProjectId(null);
    try {
      window.localStorage.removeItem("citetrace_active_project_id");
      const url = new URL(window.location.href);
      url.searchParams.delete("project");
      window.history.replaceState({}, "", url.toString());
    } catch {
      // Ignore
    }
  }, []);

  if (isCheckingAuth) {
    return (
      <div
        className={`flex h-screen w-screen flex-col items-center justify-center gap-3 ${
          theme === "soft-dark"
            ? "bg-[#14191f] text-[#e6edf3]"
            : "bg-[#f5f3ec] text-[#1f2937]"
        }`}
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#239b56] text-white shadow-md">
          <Sparkles className="w-6 h-6" />
        </div>
        <div className="inline-flex items-center gap-2 text-xs font-medium opacity-80">
          <Loader2 className="w-4 h-4 animate-spin text-[#27b863]" />
          <span>Memeriksa sesi login...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        theme={theme}
        onChangeTheme={setTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (!activeProjectId) {
    return (
      <ProjectsDashboard
        user={user}
        theme={theme}
        onChangeTheme={setTheme}
        onOpenProject={handleOpenProject}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <WorkspaceLayout
      key={activeProjectId}
      initialProjectId={activeProjectId}
      authUser={user}
      themeOverride={theme}
      onThemeChange={setTheme}
      onBackToDashboard={handleBackToDashboard}
      onLogout={handleLogout}
    />
  );
}

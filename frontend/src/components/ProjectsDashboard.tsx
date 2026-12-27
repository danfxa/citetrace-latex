"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  FilePlus2,
  FolderKanban,
  FolderUp,
  HelpCircle,
  Info,
  KeyRound,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  Upload,
  User,
  Users,
  X,
} from "lucide-react";
import {
  AuthUser,
  FileKind,
  PersistedWorkspaceState,
  ProjectFile,
  ProjectSummary,
  ThemeMode,
} from "@/types/project";

type DashboardNav =
  | "all"
  | "yours"
  | "shared"
  | "archive"
  | "trash"
  | `tag:${string}`;

interface UserProjectPrefs {
  archivedIds: string[];
  trashedIds: string[];
  tags: string[];
  projectTags: Record<string, string[]>;
}

interface ProjectsDashboardProps {
  user: AuthUser;
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
  onOpenProject: (projectId: string) => void;
  onLogout: () => Promise<void>;
}

const IMAGE_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".eps",
];

function classifyUploadedFileKind(filename: string): FileKind | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".tex")) return "tex";
  if (lower.endsWith(".bib")) return "bib";
  if (lower.endsWith(".sty") || lower.endsWith(".cls")) return "sty";
  if (IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))) return "image";
  if (lower.endsWith(".pdf")) return "asset-pdf";
  return null;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function formatRelativeTime(isoString: string): string {
  const ts = new Date(isoString).getTime();
  if (Number.isNaN(ts)) return "just now";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "a few seconds ago";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 2) return "a minute ago";
  if (diffMin < 60) return `${diffMin} minutes ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 2) return "an hour ago";
  if (diffHr < 24) return `${diffHr} hours ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "a day ago";
  if (diffDays < 30) return `${diffDays} days ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths === 1) return "a month ago";
  if (diffMonths < 12) return `${diffMonths} months ago`;
  const diffYears = Math.floor(diffMonths / 12);
  return diffYears === 1 ? "a year ago" : `${diffYears} years ago`;
}

function createBlankProjectFiles(title: string): Array<Omit<ProjectFile, "rawFile">> {
  const tex = String.raw`\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{hyperref}

\title{${title}}
\author{Author Name}
\date{\today}

\begin{document}
\maketitle

\section{Introduction}
Mulai menulis naskah LaTeX Anda di sini dan tambahkan sitasi seperti \cite{vaswani2017}.

\bibliographystyle{plain}
\bibliography{references}
\end{document}
`;
  const bib = String.raw`@inproceedings{vaswani2017,
  title     = {Attention Is All You Need},
  author    = {Vaswani, Ashish and Shazeer, Noam and Parmar, Niki and Uszkoreit, Jakob and Jones, Llion and Gomez, Aidan N and Kaiser, Lukasz and Polosukhin, Illia},
  booktitle = {Advances in Neural Information Processing Systems},
  year      = {2017}
}
`;
  return [
    { id: "file-main-tex", name: "main.tex", kind: "tex", content: tex },
    { id: "file-refs-bib", name: "references.bib", kind: "bib", content: bib },
  ];
}

const DEFAULT_PREFS: UserProjectPrefs = {
  archivedIds: [],
  trashedIds: [],
  tags: [],
  projectTags: {},
};

export default function ProjectsDashboard({
  user,
  theme,
  onChangeTheme,
  onOpenProject,
  onLogout,
}: ProjectsDashboardProps) {
  const isDark = theme === "soft-dark";
  const prefsKey = `citetrace_dashboard_prefs_${user.id}`;

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [storageMode, setStorageMode] = useState<string>("cloud");
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [activeNav, setActiveNav] = useState<DashboardNav>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortDesc, setSortDesc] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [prefs, setPrefs] = useState<UserProjectPrefs>(DEFAULT_PREFS);

  // Dropdowns & Modals
  const [isNewMenuOpen, setIsNewMenuOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const [joinToken, setJoinToken] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [isAddingTag, setIsAddingTag] = useState(false);
  const [newTagInput, setNewTagInput] = useState("");
  const [tagPopoverProjectId, setTagPopoverProjectId] = useState<string | null>(
    null
  );

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const folderInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  // Load per-user dashboard organization prefs (archive, trash, tags)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(prefsKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<UserProjectPrefs>;
        setPrefs({
          archivedIds: Array.isArray(parsed.archivedIds)
            ? parsed.archivedIds
            : [],
          trashedIds: Array.isArray(parsed.trashedIds) ? parsed.trashedIds : [],
          tags: Array.isArray(parsed.tags) ? parsed.tags : [],
          projectTags: parsed.projectTags ?? {},
        });
      } else {
        setPrefs(DEFAULT_PREFS);
      }
    } catch {
      setPrefs(DEFAULT_PREFS);
    }
  }, [prefsKey]);

  const updatePrefs = useCallback(
    (updater: (prev: UserProjectPrefs) => UserProjectPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        try {
          window.localStorage.setItem(prefsKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    [prefsKey]
  );

  // Fetch user's isolated projects list
  const fetchProjects = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/workspace", {
        cache: "no-store",
        headers: { "x-citetrace-user-id": user.id },
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errData.error || "Gagal memuat daftar proyek.");
      }
      const data = (await res.json()) as {
        projects?: ProjectSummary[];
        storageMode?: string;
      };
      setProjects(data.projects ?? []);
      setStorageMode(data.storageMode === "supabase" ? "Cloud Sync" : "Lokal");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal memuat daftar proyek."
      );
    } finally {
      setIsLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    fetchProjects();
  }, [fetchProjects]);

  // Close popovers on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (newMenuRef.current && !newMenuRef.current.contains(target)) {
        setIsNewMenuOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Auto-dismiss transient notices
  useEffect(() => {
    if (!noticeMsg) return;
    const t = setTimeout(() => setNoticeMsg(null), 4000);
    return () => clearTimeout(t);
  }, [noticeMsg]);

  const archivedSet = useMemo(
    () => new Set(prefs.archivedIds),
    [prefs.archivedIds]
  );
  const trashedSet = useMemo(
    () => new Set(prefs.trashedIds),
    [prefs.trashedIds]
  );

  const visibleProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = projects.filter((p) => {
      const isTrashed = trashedSet.has(p.id);
      const isArchived = archivedSet.has(p.id);
      const isOwner = p.isOwner !== false;
      const pTags = prefs.projectTags[p.id] ?? [];

      if (activeNav === "trash") {
        if (!isTrashed) return false;
      } else if (activeNav === "archive") {
        if (!isArchived || isTrashed) return false;
      } else if (activeNav === "yours") {
        if (!isOwner || isArchived || isTrashed) return false;
      } else if (activeNav === "shared") {
        if (isOwner || isArchived || isTrashed) return false;
      } else if (activeNav.startsWith("tag:")) {
        const tagName = activeNav.slice(4);
        if (isTrashed || !pTags.includes(tagName)) return false;
      } else {
        // "all": active (non-archived, non-trashed) projects
        if (isArchived || isTrashed) return false;
      }

      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.ownerName ?? "You").toLowerCase().includes(q) ||
        pTags.some((t) => t.toLowerCase().includes(q))
      );
    });

    return filtered.sort((a, b) => {
      const ta = new Date(a.updatedAt).getTime() || 0;
      const tb = new Date(b.updatedAt).getTime() || 0;
      return sortDesc ? tb - ta : ta - tb;
    });
  }, [
    projects,
    searchQuery,
    activeNav,
    archivedSet,
    trashedSet,
    prefs.projectTags,
    sortDesc,
  ]);

  const activeNavTitle = useMemo(() => {
    if (activeNav === "all") return "All projects";
    if (activeNav === "yours") return "Your workspace";
    if (activeNav === "shared") return "Shared with you";
    if (activeNav === "archive") return "Archive";
    if (activeNav === "trash") return "Trash";
    if (activeNav.startsWith("tag:")) return activeNav.slice(4);
    return "All projects";
  }, [activeNav]);

  const handleCreateBlankProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectTitle.trim();
    if (!trimmed) return;
    setIsCreating(true);
    setErrorMsg(null);

    try {
      const safeUid = user.id.replace(/[^a-zA-Z0-9_-]/g, "");
      const newId = `proj_${safeUid}_${Date.now()}`;
      const blankFiles = createBlankProjectFiles(trimmed);

      const payload: PersistedWorkspaceState & { ownerName: string } = {
        projectId: newId,
        projectName: trimmed,
        projectFolderPath: null,
        pdfFolderPath: null,
        latexFiles: blankFiles,
        latexFolders: [],
        referencePdfs: [],
        pdfFolders: [],
        openTabIds: ["file-main-tex", "file-refs-bib"],
        activeEditorFileId: "file-main-tex",
        lastActiveTexId: "file-main-tex",
        mainDocumentFileId: "file-main-tex",
        selectedPdfId: null,
        theme,
        paneOrder: ["sidebar", "editor", "viewer"],
        paneWidths: { sidebar: 21, editor: 41, viewer: 38 },
        splitRatio: 50,
        ownerName: user.name,
      };

      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": user.id,
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || "Gagal membuat proyek baru.");
      }

      setIsCreateModalOpen(false);
      setNewProjectTitle("");
      onOpenProject(newId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal membuat proyek baru."
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleUploadProjectFolder = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setIsCreating(true);
    setErrorMsg(null);
    try {
      const files = Array.from(fileList);
      const firstRel =
        (files[0] as File & { webkitRelativePath?: string })
          .webkitRelativePath || files[0].name;
      const rootFolderName = firstRel.includes("/")
        ? firstRel.split("/")[0]
        : "Proyek Unggahan";

      const importedLatex: Array<Omit<ProjectFile, "rawFile">> = [];
      const foldersSet = new Set<string>();

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const kind = classifyUploadedFileKind(f.name);
        if (!kind) continue;

        const rel =
          (f as File & { webkitRelativePath?: string }).webkitRelativePath ||
          f.name;
        const parts = rel.split("/").filter(Boolean);
        // Strip top-level folder name so internal subfolders stay intact
        const subParts = parts.length > 1 ? parts.slice(1, -1) : [];
        const folder = subParts.length > 0 ? subParts.join("/") : undefined;
        if (folder) foldersSet.add(folder);

        const id = `file-${Date.now()}-${i}-${f.name.replace(/[^a-zA-Z0-9]/g, "")}`;

        if (kind === "tex" || kind === "bib" || kind === "sty") {
          const content = await f.text();
          importedLatex.push({
            id,
            name: f.name,
            kind,
            folder,
            content,
            sizeBytes: f.size,
          });
        } else if (kind === "image" && f.size <= 1.5 * 1024 * 1024) {
          const dataUrl = await readFileAsDataUrl(f);
          importedLatex.push({
            id,
            name: f.name,
            kind,
            folder,
            assetUrl: dataUrl,
            sizeBytes: f.size,
          });
        }
      }

      if (importedLatex.length === 0) {
        setErrorMsg(
          "Tidak ditemukan file .tex, .bib, .sty, atau gambar pada folder yang dipilih."
        );
        return;
      }

      const mainTex =
        importedLatex.find(
          (f) => f.kind === "tex" && f.name.toLowerCase() === "main.tex"
        ) ??
        importedLatex.find(
          (f) => f.kind === "tex" && (f.content || "").includes("\\begin{document}")
        ) ??
        importedLatex.find((f) => f.kind === "tex") ??
        importedLatex[0];

      const safeUid = user.id.replace(/[^a-zA-Z0-9_-]/g, "");
      const newId = `proj_${safeUid}_${Date.now()}`;

      const payload: PersistedWorkspaceState & { ownerName: string } = {
        projectId: newId,
        projectName: rootFolderName,
        projectFolderPath: null,
        pdfFolderPath: null,
        latexFiles: importedLatex,
        latexFolders: Array.from(foldersSet).sort(),
        referencePdfs: [],
        pdfFolders: [],
        openTabIds: importedLatex
          .filter((f) => f.kind === "tex" || f.kind === "bib")
          .slice(0, 5)
          .map((f) => f.id),
        activeEditorFileId: mainTex.id,
        lastActiveTexId: mainTex.id,
        mainDocumentFileId: mainTex.id,
        selectedPdfId: null,
        theme,
        paneOrder: ["sidebar", "editor", "viewer"],
        paneWidths: { sidebar: 21, editor: 41, viewer: 38 },
        splitRatio: 50,
        ownerName: user.name,
      };

      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": user.id,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Gagal menyimpan proyek dari folder.");

      onOpenProject(newId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal mengunggah folder proyek."
      );
    } finally {
      setIsCreating(false);
      e.target.value = "";
    }
  };

  const handleImportJsonBackup = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsCreating(true);
    setErrorMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as PersistedWorkspaceState;
      if (!Array.isArray(parsed.latexFiles)) {
        throw new Error("Format file backup JSON tidak valid.");
      }

      const safeUid = user.id.replace(/[^a-zA-Z0-9_-]/g, "");
      const newId = `proj_${safeUid}_${Date.now()}`;
      const projectName =
        parsed.projectName?.trim() || file.name.replace(/\.json$/i, "");

      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": user.id,
        },
        body: JSON.stringify({
          ...parsed,
          projectId: newId,
          projectName,
          ownerName: user.name,
        }),
      });
      if (!res.ok) throw new Error("Gagal mengimpor backup proyek.");

      onOpenProject(newId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal membaca file backup JSON."
      );
    } finally {
      setIsCreating(false);
      e.target.value = "";
    }
  };

  const handleJoinByToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinToken.trim().toUpperCase();
    if (!cleaned) return;
    setIsJoining(true);
    setJoinError(null);

    try {
      const res = await fetch("/api/projects/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": user.id,
        },
        body: JSON.stringify({
          token: cleaned,
          displayName: user.name,
          email: user.email,
          clientUserId: user.id,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        projectId?: string;
        projectName?: string;
        error?: string;
      };

      if (!res.ok || !data.projectId) {
        setJoinError(data.error || "Kode token tidak valid atau kedaluwarsa.");
        return;
      }

      setIsJoinModalOpen(false);
      setJoinToken("");
      setNoticeMsg(
        `Berhasil bergabung ke proyek "${data.projectName || data.projectId}".`
      );
      await fetchProjects();
      onOpenProject(data.projectId);
    } catch {
      setJoinError("Gagal menghubungi server kolaborasi.");
    } finally {
      setIsJoining(false);
    }
  };

  const handleRenameSubmit = async (projectId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;

    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": user.id,
        },
        body: JSON.stringify({
          action: "rename",
          targetProjectId: projectId,
          newName: trimmed,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { projects?: ProjectSummary[] };
        if (data.projects) setProjects(data.projects);
        setNoticeMsg("Nama proyek diperbarui.");
      }
    } catch {
      setErrorMsg("Gagal mengubah nama proyek.");
    }
  };

  const handleMoveToTrash = (projectIds: string[]) => {
    updatePrefs((prev) => {
      const nextTrashed = new Set(prev.trashedIds);
      const nextArchived = new Set(prev.archivedIds);
      projectIds.forEach((id) => {
        nextTrashed.add(id);
        nextArchived.delete(id);
      });
      return {
        ...prev,
        trashedIds: Array.from(nextTrashed),
        archivedIds: Array.from(nextArchived),
      };
    });
    setSelectedIds(new Set());
    setNoticeMsg(`${projectIds.length} proyek dipindahkan ke Trash.`);
  };

  const handleRestoreFromTrash = (projectIds: string[]) => {
    updatePrefs((prev) => ({
      ...prev,
      trashedIds: prev.trashedIds.filter((id) => !projectIds.includes(id)),
    }));
    setSelectedIds(new Set());
    setNoticeMsg(`${projectIds.length} proyek dipulihkan dari Trash.`);
  };

  const handleToggleArchive = (projectIds: string[], archive: boolean) => {
    updatePrefs((prev) => {
      const next = new Set(prev.archivedIds);
      projectIds.forEach((id) => {
        if (archive) next.add(id);
        else next.delete(id);
      });
      return { ...prev, archivedIds: Array.from(next) };
    });
    setSelectedIds(new Set());
    setNoticeMsg(
      archive
        ? `${projectIds.length} proyek diarsipkan.`
        : `${projectIds.length} proyek dikembalikan ke All projects.`
    );
  };

  const handlePermanentDelete = async (projectId: string) => {
    if (
      !window.confirm(
        "Hapus proyek ini secara permanen dari server? Tindakan ini tidak bisa dibatalkan."
      )
    ) {
      return;
    }

    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-citetrace-user-id": user.id,
        },
        body: JSON.stringify({
          action: "delete",
          targetProjectId: projectId,
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(d.error || "Gagal menghapus proyek secara permanen.");
        return;
      }
      const data = (await res.json()) as { projects?: ProjectSummary[] };
      if (data.projects) setProjects(data.projects);
      updatePrefs((prev) => ({
        ...prev,
        trashedIds: prev.trashedIds.filter((id) => id !== projectId),
        archivedIds: prev.archivedIds.filter((id) => id !== projectId),
      }));
      setNoticeMsg("Proyek dihapus permanen.");
    } catch {
      setErrorMsg("Gagal menghapus proyek.");
    }
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const tag = newTagInput.trim();
    if (!tag) return;
    updatePrefs((prev) => ({
      ...prev,
      tags: prev.tags.includes(tag) ? prev.tags : [...prev.tags, tag],
    }));
    setNewTagInput("");
    setIsAddingTag(false);
  };

  const handleToggleProjectTag = (projectId: string, tag: string) => {
    updatePrefs((prev) => {
      const current = prev.projectTags[projectId] ?? [];
      const next = current.includes(tag)
        ? current.filter((t) => t !== tag)
        : [...current, tag];
      return {
        ...prev,
        projectTags: { ...prev.projectTags, [projectId]: next },
      };
    });
  };

  const allVisibleSelected =
    visibleProjects.length > 0 &&
    visibleProjects.every((p) => selectedIds.has(p.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleProjects.map((p) => p.id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const navCounts = useMemo(() => {
    let all = 0;
    let yours = 0;
    let shared = 0;
    let archive = 0;
    let trash = 0;
    for (const p of projects) {
      if (trashedSet.has(p.id)) {
        trash++;
      } else if (archivedSet.has(p.id)) {
        archive++;
      } else {
        all++;
        if (p.isOwner === false) shared++;
        else yours++;
      }
    }
    return { all, yours, shared, archive, trash };
  }, [projects, archivedSet, trashedSet]);

  const userDisplayUpper = user.name.toUpperCase();

  return (
    <div
      className={`flex h-screen w-screen overflow-hidden transition-colors ${
        isDark
          ? "bg-[#1e252e] text-[#e6edf3]"
          : "bg-[#f5f3ec] text-[#1f2937]"
      }`}
    >
      {/* Hidden File Inputs for Folder & JSON Upload */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory is standard in Chromium/WebKit browsers
        webkitdirectory=""
        directory=""
        onChange={handleUploadProjectFolder}
        className="hidden"
      />
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleImportJsonBackup}
        className="hidden"
      />

      {/* LEFT SIDEBAR (Overleaf style) */}
      <aside
        className={`flex w-60 shrink-0 flex-col border-r select-none ${
          isDark
            ? "bg-[#14191f] border-[#242c36]"
            : "bg-[#ece9df] border-[#d6d1c4]"
        }`}
      >
        {/* Brand Header */}
        <div className="px-4 pt-4 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#239b56] text-white shadow-xs">
              <Sparkles className="w-4 h-4" />
            </div>
            <span className="text-[21px] font-extrabold tracking-tight text-[#27b863] leading-none">
              CiteTrace
            </span>
          </div>
          <p
            className={`mt-1 text-[10px] tracking-wide ${
              isDark ? "text-[#8b96a6]" : "text-[#6b7280]"
            }`}
          >
            An <span className="font-semibold">AI LaTeX Citation</span> Solution
          </p>
        </div>

        {/* Main Sidebar Navigation */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1">
          {(
            [
              {
                id: "all" as const,
                label: "All projects",
                icon: FolderKanban,
                count: navCounts.all,
              },
              {
                id: "yours" as const,
                label: "Your workspace",
                icon: User,
                count: navCounts.yours,
              },
              {
                id: "shared" as const,
                label: "Shared with you",
                icon: Users,
                count: navCounts.shared,
              },
              {
                id: "archive" as const,
                label: "Archive",
                icon: Archive,
                count: navCounts.archive,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveNav(item.id);
                  setSelectedIds(new Set());
                }}
                className={`w-full flex items-center justify-between rounded-md px-3 py-2 text-[13px] font-medium transition ${
                  active
                    ? "bg-[#1e7a44] text-white font-semibold shadow-2xs"
                    : isDark
                    ? "text-[#c5cdd8] hover:bg-[#1e2630]"
                    : "text-[#374151] hover:bg-[#e1ddd0]"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active
                        ? "text-white"
                        : isDark
                        ? "text-[#8b96a6]"
                        : "text-[#6b7280]"
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count > 0 && (
                  <span
                    className={`text-[11px] px-1.5 py-0.5 rounded ${
                      active
                        ? "bg-white/15 text-white"
                        : isDark
                        ? "text-[#7a8698]"
                        : "text-[#6b7280]"
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}

          {/* Divider */}
          <div
            className={`my-3 border-t ${
              isDark ? "border-[#242c36]" : "border-[#d6d1c4]"
            }`}
          />

          {/* Project Tags Section */}
          <div className="px-2">
            <div className="flex items-center justify-between mb-2">
              <span
                className={`flex items-center gap-2 text-[12px] font-semibold ${
                  isDark ? "text-[#9aa5b4]" : "text-[#4b5563]"
                }`}
              >
                <Tag className="w-3.5 h-3.5" />
                Project tags
              </span>
              <button
                type="button"
                onClick={() => setIsAddingTag((prev) => !prev)}
                title="Tambah tag baru"
                className={`rounded p-0.5 transition ${
                  isDark
                    ? "text-[#8b96a6] hover:bg-[#222b36] hover:text-white"
                    : "text-[#6b7280] hover:bg-[#dedad0] hover:text-[#111827]"
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {isAddingTag && (
              <form onSubmit={handleAddTag} className="mb-2 flex gap-1">
                <input
                  type="text"
                  autoFocus
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  placeholder="Nama tag..."
                  className={`min-w-0 flex-1 rounded border px-2 py-1 text-xs outline-none ${
                    isDark
                      ? "bg-[#1a212a] border-[#2e3846] text-white focus:border-[#27b863]"
                      : "bg-white border-[#c7c1b3] text-[#111827] focus:border-[#239b56]"
                  }`}
                />
                <button
                  type="submit"
                  className="rounded bg-[#239b56] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#1e8449]"
                >
                  OK
                </button>
              </form>
            )}

            {prefs.tags.length === 0 ? (
              <p
                className={`pl-5 pr-1 text-[11.5px] leading-relaxed ${
                  isDark ? "text-[#7a8698]" : "text-[#6b7280]"
                }`}
              >
                Add tags to your projects to organize your work.
              </p>
            ) : (
              <div className="space-y-0.5">
                {prefs.tags.map((tag) => {
                  const navId: DashboardNav = `tag:${tag}`;
                  const active = activeNav === navId;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveNav(navId)}
                      className={`w-full flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition ${
                        active
                          ? "bg-[#1e7a44] text-white font-semibold"
                          : isDark
                          ? "text-[#c5cdd8] hover:bg-[#1e2630]"
                          : "text-[#374151] hover:bg-[#e1ddd0]"
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span className="h-2 w-2 rounded-full bg-[#27b863] shrink-0" />
                        <span className="truncate">{tag}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Divider */}
          <div
            className={`my-3 border-t ${
              isDark ? "border-[#242c36]" : "border-[#d6d1c4]"
            }`}
          />

          {/* Secondary Section: Join Token & Trash */}
          <button
            type="button"
            onClick={() => {
              setJoinError(null);
              setIsJoinModalOpen(true);
            }}
            className={`w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-medium transition ${
              isDark
                ? "text-[#c5cdd8] hover:bg-[#1e2630]"
                : "text-[#374151] hover:bg-[#e1ddd0]"
            }`}
          >
            <BookOpen
              className={`w-4 h-4 ${
                isDark ? "text-[#8b96a6]" : "text-[#6b7280]"
              }`}
            />
            <span>Join via Token</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav("trash");
              setSelectedIds(new Set());
            }}
            className={`w-full flex items-center justify-between rounded-md px-3 py-2 text-[13px] font-medium transition ${
              activeNav === "trash"
                ? "bg-[#1e7a44] text-white font-semibold"
                : isDark
                ? "text-[#c5cdd8] hover:bg-[#1e2630]"
                : "text-[#374151] hover:bg-[#e1ddd0]"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Trash2
                className={`w-4 h-4 ${
                  activeNav === "trash"
                    ? "text-white"
                    : isDark
                    ? "text-[#8b96a6]"
                    : "text-[#6b7280]"
                }`}
              />
              <span>Trash</span>
            </span>
            {navCounts.trash > 0 && (
              <span
                className={`text-[11px] px-1.5 py-0.5 rounded ${
                  activeNav === "trash"
                    ? "bg-white/15 text-white"
                    : isDark
                    ? "text-[#7a8698]"
                    : "text-[#6b7280]"
                }`}
              >
                {navCounts.trash}
              </span>
            )}
          </button>
        </nav>

        {/* Sidebar Bottom User Profile & Theme Switcher */}
        <div
          className={`border-t px-3 py-2.5 ${
            isDark ? "border-[#242c36]" : "border-[#d6d1c4]"
          }`}
        >
          {/* User Account Row */}
          <div className="relative" ref={userMenuRef}>
            <button
              type="button"
              onClick={() => setIsUserMenuOpen((prev) => !prev)}
              className={`w-full flex items-center justify-between rounded-md px-2 py-1.5 text-xs transition ${
                isDark
                  ? "text-[#d7dee8] hover:bg-[#1e2630]"
                  : "text-[#1f2937] hover:bg-[#e1ddd0]"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#27b863]/50 bg-[#239b56]/15 text-[11px] font-bold text-[#27b863]">
                  {userDisplayUpper.slice(0, 1)}
                </span>
                <span className="truncate font-semibold tracking-wide text-[11.5px]">
                  {userDisplayUpper}
                </span>
              </span>
              <MoreVertical className="w-3.5 h-3.5 shrink-0 opacity-70" />
            </button>

            {isUserMenuOpen && (
              <div
                className={`absolute bottom-full left-0 right-0 mb-2 rounded-xl border shadow-xl p-1.5 z-40 ${
                  isDark
                    ? "bg-[#1a212a] border-[#2e3846] text-[#e6edf3]"
                    : "bg-white border-[#d6d1c4] text-[#1f2937]"
                }`}
              >
                <div
                  className={`px-2.5 py-2 border-b mb-1 ${
                    isDark ? "border-[#2a3340]" : "border-[#ece9df]"
                  }`}
                >
                  <div className="text-xs font-bold truncate">{user.name}</div>
                  <div
                    className={`text-[11px] truncate ${
                      isDark ? "text-[#8b96a6]" : "text-[#6b7280]"
                    }`}
                  >
                    {user.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    setIsJoinModalOpen(true);
                  }}
                  className={`w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition ${
                    isDark ? "hover:bg-[#242e3b]" : "hover:bg-[#f1efe7]"
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#27b863]" />
                  <span>Gabung Kode Token</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setIsUserMenuOpen(false);
                    await onLogout();
                  }}
                  className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-red-400 hover:bg-red-500/10 transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Keluar (Log out)</span>
                </button>
              </div>
            )}
          </div>

          {/* Bottom Icons Row: Help + Theme Pill (Sun / Monitor / Moon) */}
          <div className="mt-2.5 flex items-center justify-between px-1.5">
            <button
              type="button"
              onClick={() =>
                setNoticeMsg(
                  "Klik judul proyek untuk membuka editor LaTeX, atau klik New project untuk membuat/mengunggah proyek."
                )
              }
              title="Bantuan singkat"
              className={`rounded-full p-1 transition ${
                isDark
                  ? "text-[#8b96a6] hover:text-white"
                  : "text-[#6b7280] hover:text-[#111827]"
              }`}
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onChangeTheme("warm-light")}
                title="Mode Terang"
                className={`flex h-7 w-7 items-center justify-center rounded-full transition ${
                  !isDark
                    ? "bg-[#239b56]/20 text-[#239b56]"
                    : "text-[#8b96a6] hover:text-white"
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeTheme(isDark ? "warm-light" : "soft-dark")
                }
                title="Ganti tema tampilan"
                className={`flex h-7 w-7 items-center justify-center rounded-full transition ${
                  isDark
                    ? "text-[#8b96a6] hover:text-white"
                    : "text-[#6b7280] hover:text-[#111827]"
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onChangeTheme("soft-dark")}
                title="Mode Gelap"
                className={`flex h-7 w-7 items-center justify-center rounded-full transition ${
                  isDark
                    ? "bg-[#239b56]/25 text-[#27b863]"
                    : "text-[#6b7280] hover:text-[#111827]"
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div
            className={`mt-2 px-1.5 text-[9.5px] font-semibold tracking-widest uppercase ${
              isDark ? "text-[#6c7788]" : "text-[#7b807b]"
            }`}
          >
            CITETRACE WORKSPACE
          </div>
        </div>
      </aside>

      {/* RIGHT MAIN CONTENT AREA */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Top Utility Strip (Overleaf Header Bar) */}
        <header
          className={`flex h-12 shrink-0 items-center justify-end gap-5 border-b px-6 text-xs font-medium ${
            isDark
              ? "bg-[#14191f] border-[#242c36] text-[#c5cdd8]"
              : "bg-[#faf8f3] border-[#d6d1c4] text-[#4b5563]"
          }`}
        >
          <button
            type="button"
            onClick={() => setIsCreateModalOpen(true)}
            className="hover:text-[#27b863] transition"
          >
            Blank Template
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="hover:text-[#27b863] transition"
          >
            Upload Folder
          </button>
          <button
            type="button"
            onClick={() => {
              setJoinError(null);
              setIsJoinModalOpen(true);
            }}
            className="hover:text-[#27b863] transition"
          >
            Join Token
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-md border border-transparent px-2 py-1 hover:border-red-500/30 hover:text-red-400 transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Log out</span>
          </button>
        </header>

        {/* Dashboard Body */}
        <main className="flex-1 overflow-y-auto px-6 sm:px-8 py-6">
          <div className="mx-auto max-w-6xl">
            {/* Page Title + Status Badge Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h1 className="text-xl font-bold tracking-tight">
                {activeNavTitle}
              </h1>

              <div
                className={`inline-flex items-center gap-1.5 text-xs ${
                  isDark ? "text-[#9aa5b4]" : "text-[#4b5563]"
                }`}
              >
                <span>
                  Workspace pribadi{" "}
                  <strong className={isDark ? "text-white" : "text-[#111827]"}>
                    CiteTrace {storageMode}
                  </strong>
                </span>
                <Info className="w-3.5 h-3.5 text-[#4da6ff]" />
              </div>
            </div>

            {/* Search Input & New Project Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="relative flex-1 min-w-[240px] max-w-2xl">
                <Search
                  className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${
                    isDark ? "text-[#7a8698]" : "text-[#6b7280]"
                  }`}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Search in ${activeNavTitle.toLowerCase()}...`}
                  className={`w-full rounded-md border pl-9 pr-3 py-1.5 text-xs sm:text-sm outline-none transition ${
                    isDark
                      ? "bg-[#151b22] border-[#394556] text-white placeholder-[#7a8698] focus:border-[#27b863]"
                      : "bg-white border-[#c7c1b3] text-[#111827] placeholder-[#9ca3af] focus:border-[#239b56]"
                  }`}
                />
              </div>

              <div className="flex items-center gap-2">
                {selectedIds.size > 0 && (
                  <div className="flex items-center gap-1.5 mr-1">
                    {activeNav === "trash" ? (
                      <button
                        type="button"
                        onClick={() =>
                          handleRestoreFromTrash(Array.from(selectedIds))
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[#239b56]/40 bg-[#239b56]/15 px-2.5 py-1.5 text-xs font-semibold text-[#27b863] hover:bg-[#239b56]/25"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restore ({selectedIds.size})
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleArchive(
                              Array.from(selectedIds),
                              activeNav !== "archive"
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                            isDark
                              ? "border-[#394556] bg-[#161c23] hover:bg-[#222b36]"
                              : "border-[#c7c1b3] bg-white hover:bg-[#ece9df]"
                          }`}
                        >
                          {activeNav === "archive" ? (
                            <>
                              <ArchiveRestore className="w-3.5 h-3.5" />
                              Unarchive
                            </>
                          ) : (
                            <>
                              <Archive className="w-3.5 h-3.5" />
                              Archive
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleMoveToTrash(Array.from(selectedIds))
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Trash
                        </button>
                      </>
                    )}
                  </div>
                )}

                {/* Green "New project" button + dropdown */}
                <div className="relative" ref={newMenuRef}>
                  <button
                    type="button"
                    disabled={isCreating}
                    onClick={() => setIsNewMenuOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#239b56] hover:bg-[#1e8449] disabled:opacity-60 px-4 py-1.5 text-xs sm:text-sm font-semibold text-white shadow-sm transition"
                  >
                    {isCreating ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <span>New project</span>
                    )}
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>

                  {isNewMenuOpen && (
                    <div
                      className={`absolute right-0 mt-2 w-60 rounded-xl border shadow-xl p-1.5 z-40 ${
                        isDark
                          ? "bg-[#1a212a] border-[#2e3846] text-[#e6edf3]"
                          : "bg-white border-[#d6d1c4] text-[#1f2937]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setIsNewMenuOpen(false);
                          setNewProjectTitle("");
                          setIsCreateModalOpen(true);
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-left transition ${
                          isDark ? "hover:bg-[#242e3b]" : "hover:bg-[#f1efe7]"
                        }`}
                      >
                        <FilePlus2 className="w-4 h-4 text-[#27b863]" />
                        <div>
                          <div className="font-semibold">Blank Project</div>
                          <div className="text-[10.5px] opacity-70">
                            Buat proyek LaTeX kosong baru
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsNewMenuOpen(false);
                          folderInputRef.current?.click();
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-left transition ${
                          isDark ? "hover:bg-[#242e3b]" : "hover:bg-[#f1efe7]"
                        }`}
                      >
                        <FolderUp className="w-4 h-4 text-[#4da6ff]" />
                        <div>
                          <div className="font-semibold">Upload Project Folder</div>
                          <div className="text-[10.5px] opacity-70">
                            Unggah folder .tex, .bib &amp; gambar
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsNewMenuOpen(false);
                          jsonInputRef.current?.click();
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-left transition ${
                          isDark ? "hover:bg-[#242e3b]" : "hover:bg-[#f1efe7]"
                        }`}
                      >
                        <Upload className="w-4 h-4 text-amber-400" />
                        <div>
                          <div className="font-semibold">Import Backup (.json)</div>
                          <div className="text-[10.5px] opacity-70">
                            Pulihkan dari file backup CiteTrace
                          </div>
                        </div>
                      </button>

                      <div
                        className={`my-1 border-t ${
                          isDark ? "border-[#2a3340]" : "border-[#ece9df]"
                        }`}
                      />

                      <button
                        type="button"
                        onClick={() => {
                          setIsNewMenuOpen(false);
                          setJoinError(null);
                          setIsJoinModalOpen(true);
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-left transition ${
                          isDark ? "hover:bg-[#242e3b]" : "hover:bg-[#f1efe7]"
                        }`}
                      >
                        <KeyRound className="w-4 h-4 text-purple-400" />
                        <div>
                          <div className="font-semibold">Gabung via Kode Token</div>
                          <div className="text-[10.5px] opacity-70">
                            Masuk ke proyek kolaborasi tim
                          </div>
                        </div>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Notices / Errors */}
            {errorMsg && (
              <div className="mb-4 flex items-center justify-between rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-400">
                <span>{errorMsg}</span>
                <button type="button" onClick={() => setErrorMsg(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {noticeMsg && (
              <div className="mb-4 flex items-center justify-between rounded-lg border border-[#239b56]/40 bg-[#239b56]/10 px-4 py-2.5 text-xs text-[#27b863]">
                <span>{noticeMsg}</span>
                <button type="button" onClick={() => setNoticeMsg(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Projects Table (Overleaf Columns: Checkbox | Title | Owner | Last modified | Actions) */}
            <div
              className={`rounded-md border overflow-hidden ${
                isDark
                  ? "bg-[#151b22] border-[#26303c]"
                  : "bg-white border-[#d6d1c4]"
              }`}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr
                      className={`border-b text-xs font-semibold ${
                        isDark
                          ? "border-[#26303c] text-[#d7dee8] bg-[#141a21]"
                          : "border-[#e2ded2] text-[#374151] bg-[#f7f5ef]"
                      }`}
                    >
                      <th className="w-10 py-3 pl-4 pr-2">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAll}
                          aria-label="Pilih semua proyek"
                          className="h-3.5 w-3.5 rounded accent-[#239b56] cursor-pointer"
                        />
                      </th>
                      <th className="py-3 px-2">Title</th>
                      <th className="w-44 py-3 px-3">Owner</th>
                      <th className="w-64 py-3 px-3">
                        <button
                          type="button"
                          onClick={() => setSortDesc((prev) => !prev)}
                          className="inline-flex items-center gap-1 hover:text-[#27b863] transition"
                        >
                          <span>Last modified</span>
                          {sortDesc ? (
                            <ArrowDown className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUp className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </th>
                      <th className="w-32 py-3 pr-4 text-right">Actions</th>
                    </tr>
                  </thead>

                  <tbody
                    className={`divide-y text-[13px] ${
                      isDark ? "divide-[#222b36]" : "divide-[#ece9df]"
                    }`}
                  >
                    {isLoading ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-16 text-center text-xs opacity-70"
                        >
                          <div className="inline-flex items-center gap-2">
                            <Loader2 className="w-4 h-4 animate-spin text-[#27b863]" />
                            <span>Memuat proyek pribadi Anda...</span>
                          </div>
                        </td>
                      </tr>
                    ) : visibleProjects.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-16 text-center px-6">
                          <div className="mx-auto max-w-sm space-y-3">
                            <FolderKanban
                              className={`w-9 h-9 mx-auto ${
                                isDark ? "text-[#4a5768]" : "text-[#9ca3af]"
                              }`}
                            />
                            <div className="text-sm font-semibold">
                              {searchQuery.trim()
                                ? `Tidak ada proyek yang cocok dengan "${searchQuery}"`
                                : activeNav === "trash"
                                ? "Trash kosong"
                                : activeNav === "archive"
                                ? "Belum ada proyek yang diarsipkan"
                                : activeNav === "shared"
                                ? "Belum ada proyek kolaborasi"
                                : "Belum ada proyek di workspace Anda"}
                            </div>
                            <p
                              className={`text-xs ${
                                isDark ? "text-[#8b96a6]" : "text-[#6b7280]"
                              }`}
                            >
                              {activeNav === "shared"
                                ? "Gunakan tombol Join via Token untuk bergabung ke proyek kolaborator lain."
                                : "Buat proyek LaTeX baru atau unggah folder proyek dari perangkat Anda."}
                            </p>
                            {activeNav !== "trash" &&
                              activeNav !== "archive" && (
                                <div className="pt-1 flex items-center justify-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setIsCreateModalOpen(true)}
                                    className="inline-flex items-center gap-1.5 rounded-full bg-[#239b56] hover:bg-[#1e8449] px-4 py-1.5 text-xs font-semibold text-white transition"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    New project
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setJoinError(null);
                                      setIsJoinModalOpen(true);
                                    }}
                                    className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-semibold transition ${
                                      isDark
                                        ? "border-[#394556] hover:bg-[#222b36]"
                                        : "border-[#c7c1b3] hover:bg-[#ece9df]"
                                    }`}
                                  >
                                    <KeyRound className="w-3.5 h-3.5 text-[#27b863]" />
                                    Gabung Token
                                  </button>
                                </div>
                              )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      visibleProjects.map((proj) => {
                        const isChecked = selectedIds.has(proj.id);
                        const pTags = prefs.projectTags[proj.id] ?? [];
                        const isTrashed = trashedSet.has(proj.id);
                        const isArchived = archivedSet.has(proj.id);

                        return (
                          <tr
                            key={proj.id}
                            className={`group transition-colors ${
                              isDark
                                ? "hover:bg-[#1c242e]"
                                : "hover:bg-[#f7f5ef]"
                            }`}
                          >
                            <td className="py-2.5 pl-4 pr-2">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelectOne(proj.id)}
                                aria-label={`Pilih ${proj.name}`}
                                className="h-3.5 w-3.5 rounded accent-[#239b56] cursor-pointer"
                              />
                            </td>

                            <td className="py-2.5 px-2">
                              {renamingId === proj.id ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleRenameSubmit(proj.id);
                                  }}
                                  className="flex items-center gap-1.5 max-w-md"
                                >
                                  <input
                                    type="text"
                                    autoFocus
                                    value={renameDraft}
                                    onChange={(e) =>
                                      setRenameDraft(e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Escape")
                                        setRenamingId(null);
                                    }}
                                    className={`flex-1 rounded border px-2 py-0.5 text-xs outline-none ${
                                      isDark
                                        ? "bg-[#11161c] border-[#27b863] text-white"
                                        : "bg-white border-[#239b56] text-[#111827]"
                                    }`}
                                  />
                                  <button
                                    type="submit"
                                    className="rounded bg-[#239b56] p-1 text-white"
                                  >
                                    <Check className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRenamingId(null)}
                                    className="rounded p-1 opacity-70 hover:opacity-100"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </form>
                              ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!isTrashed) onOpenProject(proj.id);
                                    }}
                                    className={`font-medium text-left transition ${
                                      isTrashed
                                        ? "opacity-60 line-through cursor-default"
                                        : isDark
                                        ? "text-[#e6edf3] hover:text-[#27b863] hover:underline"
                                        : "text-[#1f2937] hover:text-[#1e7a44] hover:underline"
                                    }`}
                                  >
                                    {proj.name}
                                  </button>

                                  {pTags.map((t) => (
                                    <span
                                      key={t}
                                      className="inline-flex items-center rounded-full bg-[#239b56]/15 border border-[#239b56]/30 px-2 py-0.5 text-[10px] font-medium text-[#27b863]"
                                    >
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>

                            <td
                              className={`py-2.5 px-3 text-xs ${
                                isDark ? "text-[#b8c2cf]" : "text-[#4b5563]"
                              }`}
                            >
                              {proj.ownerName || "You"}
                            </td>

                            <td
                              className={`py-2.5 px-3 text-xs ${
                                isDark ? "text-[#b8c2cf]" : "text-[#4b5563]"
                              }`}
                            >
                              {formatRelativeTime(proj.updatedAt)} by{" "}
                              {proj.lastModifiedBy || proj.ownerName || "You"}
                            </td>

                            <td className="py-2.5 pr-4 text-right">
                              <div className="inline-flex items-center gap-1 opacity-75 group-hover:opacity-100 transition-opacity relative">
                                {!isTrashed && prefs.tags.length > 0 && (
                                  <div className="relative">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setTagPopoverProjectId((prev) =>
                                          prev === proj.id ? null : proj.id
                                        )
                                      }
                                      title="Atur Tag"
                                      className={`rounded p-1.5 transition ${
                                        isDark
                                          ? "hover:bg-[#2a3441] text-[#9aa5b4]"
                                          : "hover:bg-[#e2ded2] text-[#4b5563]"
                                      }`}
                                    >
                                      <Tag className="w-3.5 h-3.5" />
                                    </button>
                                    {tagPopoverProjectId === proj.id && (
                                      <div
                                        className={`absolute right-0 mt-1 w-40 rounded-lg border p-1.5 shadow-xl z-30 text-left ${
                                          isDark
                                            ? "bg-[#1a212a] border-[#2e3846]"
                                            : "bg-white border-[#d6d1c4]"
                                        }`}
                                      >
                                        {prefs.tags.map((tag) => {
                                          const hasTag = pTags.includes(tag);
                                          return (
                                            <button
                                              key={tag}
                                              type="button"
                                              onClick={() =>
                                                handleToggleProjectTag(
                                                  proj.id,
                                                  tag
                                                )
                                              }
                                              className={`w-full flex items-center justify-between rounded px-2 py-1 text-xs ${
                                                isDark
                                                  ? "hover:bg-[#242e3b]"
                                                  : "hover:bg-[#f1efe7]"
                                              }`}
                                            >
                                              <span className="truncate">
                                                {tag}
                                              </span>
                                              {hasTag && (
                                                <Check className="w-3 h-3 text-[#27b863]" />
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {!isTrashed && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRenamingId(proj.id);
                                        setRenameDraft(proj.name);
                                      }}
                                      title="Ganti nama proyek"
                                      className={`rounded p-1.5 transition ${
                                        isDark
                                          ? "hover:bg-[#2a3441] text-[#9aa5b4]"
                                          : "hover:bg-[#e2ded2] text-[#4b5563]"
                                      }`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleToggleArchive(
                                          [proj.id],
                                          !isArchived
                                        )
                                      }
                                      title={
                                        isArchived
                                          ? "Keluarkan dari Archive"
                                          : "Arsipkan proyek"
                                      }
                                      className={`rounded p-1.5 transition ${
                                        isDark
                                          ? "hover:bg-[#2a3441] text-[#9aa5b4]"
                                          : "hover:bg-[#e2ded2] text-[#4b5563]"
                                      }`}
                                    >
                                      {isArchived ? (
                                        <ArchiveRestore className="w-3.5 h-3.5" />
                                      ) : (
                                        <Archive className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleMoveToTrash([proj.id])
                                      }
                                      title="Pindahkan ke Trash"
                                      className={`rounded p-1.5 transition hover:text-red-400 ${
                                        isDark
                                          ? "hover:bg-[#2a3441] text-[#9aa5b4]"
                                          : "hover:bg-[#e2ded2] text-[#4b5563]"
                                      }`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}

                                {isTrashed && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleRestoreFromTrash([proj.id])
                                      }
                                      title="Pulihkan proyek"
                                      className="rounded p-1.5 text-[#27b863] hover:bg-[#239b56]/15 transition"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handlePermanentDelete(proj.id)
                                      }
                                      title="Hapus permanen"
                                      className="rounded p-1.5 text-red-400 hover:bg-red-500/15 transition"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* Modal: Create Blank Project */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div
            className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl ${
              isDark
                ? "bg-[#1a212a] border-[#2e3846] text-[#e6edf3]"
                : "bg-white border-[#d6d1c4] text-[#1f2937]"
            }`}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold">Buat Proyek LaTeX Baru</h2>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="rounded p-1 opacity-70 hover:opacity-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateBlankProject} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Nama Proyek
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  placeholder="Contoh: Proposal Tesis Bab 1"
                  className={`w-full rounded-xl border px-3.5 py-2 text-sm outline-none ${
                    isDark
                      ? "bg-[#12171d] border-[#2e3846] text-white focus:border-[#27b863]"
                      : "bg-[#faf8f3] border-[#c7c1b3] text-[#111827] focus:border-[#239b56]"
                  }`}
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
                    isDark ? "hover:bg-[#242e3b]" : "hover:bg-[#ece9df]"
                  }`}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isCreating || !newProjectTitle.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#239b56] hover:bg-[#1e8449] disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white"
                >
                  {isCreating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Buat &amp; Buka Editor</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Join Collaborator Token */}
      {isJoinModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div
            className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl ${
              isDark
                ? "bg-[#1a212a] border-[#2e3846] text-[#e6edf3]"
                : "bg-white border-[#d6d1c4] text-[#1f2937]"
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-bold flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#27b863]" />
                Gabung Proyek Kolaborasi
              </h2>
              <button
                type="button"
                onClick={() => setIsJoinModalOpen(false)}
                className="rounded p-1 opacity-70 hover:opacity-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p
              className={`text-xs mb-4 ${
                isDark ? "text-[#9aa5b4]" : "text-[#6b7280]"
              }`}
            >
              Masukkan kode token undangan (contoh:{" "}
              <code className="font-mono text-[#27b863]">CT-XXXX-XXXX</code>)
              dari pemilik proyek. Proyek tersebut akan langsung muncul di tab{" "}
              <strong>Shared with you</strong>.
            </p>
            {joinError && (
              <div className="mb-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                {joinError}
              </div>
            )}
            <form onSubmit={handleJoinByToken} className="space-y-4">
              <input
                type="text"
                autoFocus
                required
                value={joinToken}
                onChange={(e) => setJoinToken(e.target.value.toUpperCase())}
                placeholder="CT-XXXX-XXXX"
                className={`w-full rounded-xl border px-3.5 py-2.5 font-mono text-sm tracking-wider uppercase outline-none ${
                  isDark
                    ? "bg-[#12171d] border-[#2e3846] text-white focus:border-[#27b863]"
                    : "bg-[#faf8f3] border-[#c7c1b3] text-[#111827] focus:border-[#239b56]"
                }`}
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsJoinModalOpen(false)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
                    isDark ? "hover:bg-[#242e3b]" : "hover:bg-[#ece9df]"
                  }`}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isJoining || !joinToken.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#239b56] hover:bg-[#1e8449] disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white"
                >
                  {isJoining && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Gabung Proyek</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

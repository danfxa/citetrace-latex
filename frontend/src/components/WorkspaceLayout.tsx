"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import dynamic from "next/dynamic";
import {
  CheckCircle2,
  ChevronDown,
  FileText,
  FolderOpen,
  FolderTree,
  HardDrive,
  HelpCircle,
  History,
  LayoutGrid,
  Loader2,
  LogOut,
  MessageSquare,
  Moon,
  Presentation,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  UserPlus,
} from "lucide-react";
import FileExplorer, {
  SidebarSection,
} from "@/components/Sidebar/FileExplorer";
import { ScannedPdfResult } from "@/components/Sidebar/ScanFolderModal";
import LatexEditor, {
  EditorCommandRequest,
  EditorCommandType,
} from "@/components/Editor/LatexEditor";
import PdfPane from "@/components/Viewer/PdfPane";
import ProjectModal from "@/components/ProjectModal";
import CollaborationModal from "@/components/CollaborationModal";
import ChangeLogModal from "@/components/ChangeLogModal";
import {
  findAllCitationsInProject,
  matchPdfFilenameToBib,
  parseBibEntries,
} from "@/lib/citationParser";
import { extractPdfSentencesFromUrl } from "@/lib/pdfClientExtractor";
import {
  deletePdfBlobFromIdb,
  loadPdfBlobFromIdb,
  savePdfBlobToIdb,
} from "@/lib/pdfIndexedDb";
import {
  classifyFolderFileKind,
  uploadProjectFolderChunked,
} from "@/lib/projectFolderUploader";
import { isBeamerLatex } from "@/lib/beamerDetector";
import { createZipBlob, ZipEntryInput } from "@/lib/zipBuilder";
import {
  AuthUser,
  ChangeLogAction,
  CitationOccurrence,
  CitationVerifyResponse,
  CollaboratorRole,
  DetectedCitation,
  EditorJumpLocation,
  FileKind,
  PaneId,
  PersistedWorkspaceState,
  ProjectFile,
  ProjectSummary,
  RightPaneMode,
  SupervisorAnnotation,
  ThemeMode,
} from "@/types/project";

const PresentationMode = dynamic(
  () => import("@/components/Viewer/PresentationMode"),
  { ssr: false }
);

const SupervisorPdfReview = dynamic(
  () => import("@/components/Viewer/SupervisorPdfReview"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-screen w-screen items-center justify-center bg-app text-xs text-secondary gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-accent" />
        <span>Menyiapkan tampilan review PDF...</span>
      </div>
    ),
  }
);

const NLP_BACKEND_URL =
  process.env.NEXT_PUBLIC_NLP_API_URL ?? "http://localhost:8000";

function classifyProjectFileKind(filename: string): FileKind | null {
  return classifyFolderFileKind(filename);
}

const INITIAL_TEX = String.raw`\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{hyperref}

\title{Semantic Citation Tracking in Scientific Writing}
\author{CiteTrace Research Group}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
Modern scientific manuscripts rely heavily on accurate attribution, yet verifying paraphrased claims against dense reference PDFs remains tedious.
\end{abstract}

\section{Introduction}
Sequence transduction architectures historically relied on recurrent or convolutional neural networks with encoder-decoder configurations.
However, the Transformer architecture dispenses with recurrence and convolutions entirely and relies solely on attention mechanisms to draw global dependencies between input and output \cite{vaswani2017}.

\section{Pre-trained Language Representations}
Bidirectional conditioning across all layers enables deep pre-trained representations to be fine-tuned with just one additional output layer for a wide range of tasks \cite{devlin2019}.

\bibliographystyle{plain}
\bibliography{references}
\end{document}
`;

const INITIAL_BIB = String.raw`@inproceedings{vaswani2017,
  title     = {Attention Is All You Need},
  author    = {Vaswani, Ashish and Shazeer, Noam and Parmar, Niki and Uszkoreit, Jakob and Jones, Llion and Gomez, Aidan N and Kaiser, Lukasz and Polosukhin, Illia},
  booktitle = {Advances in Neural Information Processing Systems},
  year      = {2017}
}

@inproceedings{devlin2019,
  title     = {BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding},
  author    = {Devlin, Jacob and Chang, Ming-Wei and Lee, Kenton and Toutanova, Kristina},
  booktitle = {Proceedings of NAACL-HLT},
  year      = {2019}
}
`;

const NEW_TEX_TEMPLATE = (titleStem: string) => String.raw`\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{hyperref}

\title{${titleStem}}
\author{Author Name}
\date{\today}

\begin{document}
\maketitle

\section{Introduction}
Write your manuscript content here and cite references such as \cite{vaswani2017}.

\bibliographystyle{plain}
\bibliography{references}
\end{document}
`;

const DEFAULT_LATEX_FILES: ProjectFile[] = [
  {
    id: "file-main-tex",
    name: "main.tex",
    kind: "tex",
    content: INITIAL_TEX,
  },
  {
    id: "file-refs-bib",
    name: "references.bib",
    kind: "bib",
    content: INITIAL_BIB,
  },
];

const DEFAULT_PANE_ORDER: PaneId[] = ["sidebar", "editor", "viewer"];
const DEFAULT_PANE_WIDTHS: Record<PaneId, number> = {
  sidebar: 21,
  editor: 41,
  viewer: 38,
};

const MIN_PANE_PCT: Record<PaneId, number> = {
  sidebar: 14,
  editor: 24,
  viewer: 22,
};

interface WorkspaceLayoutProps {
  initialProjectId?: string | null;
  authUser?: AuthUser | null;
  onBackToDashboard?: () => void;
  onLogout?: () => Promise<void> | void;
  themeOverride?: ThemeMode;
  onThemeChange?: (theme: ThemeMode) => void;
}

export default function WorkspaceLayout({
  initialProjectId = null,
  authUser = null,
  onBackToDashboard,
  onLogout,
  themeOverride,
  onThemeChange,
}: WorkspaceLayoutProps = {}) {
  const [isHydrated, setIsHydrated] = useState(false);
  const [workspaceLoadError, setWorkspaceLoadError] = useState<string | null>(
    null
  );
  const hasSuccessfulLoadRef = useRef(false);
  const [isSavingState, setIsSavingState] = useState(false);
  const isSwitchingProjectRef = useRef(false);
  const dirtyLatexFileIdsRef = useRef<Set<string>>(new Set());
  const persistedAssetIdsRef = useRef<Set<string>>(new Set());
  const verificationCacheRef = useRef<Map<string, CitationVerifyResponse>>(
    new Map()
  );

  const [activeProjectId, setActiveProjectId] = useState<string>(
    initialProjectId || "default"
  );
  const [activeProjectName, setActiveProjectName] =
    useState<string>("Proyek Utama");
  const [projectFolderPath, setProjectFolderPath] = useState<string | null>(
    null
  );
  const [pdfFolderPath, setPdfFolderPath] = useState<string | null>(null);
  const [isDiskSyncing, setIsDiskSyncing] = useState<boolean>(false);
  const [lastDiskSyncTime, setLastDiskSyncTime] = useState<Date | null>(null);
  const [projectsList, setProjectsList] = useState<ProjectSummary[]>([]);
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [isCollabModalOpen, setIsCollabModalOpen] = useState(false);
  const [isChangeLogModalOpen, setIsChangeLogModalOpen] = useState(false);
  const [currentUserRole, setCurrentUserRole] =
    useState<CollaboratorRole>("owner");
  const [annotations, setAnnotations] = useState<SupervisorAnnotation[]>([]);
  const [isLoadingAnnotations, setIsLoadingAnnotations] = useState(false);
  const [isPresentationModeOpen, setIsPresentationModeOpen] = useState(false);
  const [isFeedbackReviewOpen, setIsFeedbackReviewOpen] = useState(false);
  const autoCompiledSupervisorProjRef = useRef<string | null>(null);
  const [currentUserName, setCurrentUserName] = useState<string>(
    authUser?.name || "Penulis Utama"
  );
  const clientUserIdRef = useRef<string>(authUser?.id || "");
  const lastLoggedContentRef = useRef<Map<string, string>>(new Map());
  const lastEditLogTimeRef = useRef<number>(0);

  const getOrCreateClientUserId = useCallback((): string => {
    if (authUser?.id) {
      clientUserIdRef.current = authUser.id;
      return authUser.id;
    }
    if (clientUserIdRef.current) return clientUserIdRef.current;
    try {
      const existing = window.localStorage.getItem("citetrace_user_id");
      if (existing && existing.length >= 6) {
        clientUserIdRef.current = existing;
        return existing;
      }
      const rand =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
          : Math.random().toString(36).slice(2, 14);
      const fresh = `usr_${rand}`;
      window.localStorage.setItem("citetrace_user_id", fresh);
      clientUserIdRef.current = fresh;
      return fresh;
    } catch {
      return "usr_session_fallback";
    }
  }, [authUser?.id]);

  const getWorkspaceHeaders = useCallback(
    (includeJson = false): Record<string, string> => ({
      "x-citetrace-user-id": getOrCreateClientUserId(),
      ...(includeJson ? { "Content-Type": "application/json" } : {}),
    }),
    [getOrCreateClientUserId]
  );

  useEffect(() => {
    if (authUser?.name) {
      setCurrentUserName(authUser.name);
      return;
    }
    try {
      const savedName = window.localStorage.getItem("citetrace_user_name");
      if (savedName && savedName.trim()) {
        setCurrentUserName(savedName.trim());
      }
    } catch {
      // Ignore storage access errors
    }
  }, [authUser?.name]);

  const handleChangeUserName = useCallback((name: string) => {
    setCurrentUserName(name);
    try {
      window.localStorage.setItem("citetrace_user_name", name);
    } catch {
      // Ignore
    }
  }, []);

  const recordChangeLog = useCallback(
    (params: {
      action: ChangeLogAction;
      summary: string;
      fileId?: string;
      fileName?: string;
      prevContent?: string;
      nextContent?: string;
      saveSnapshot?: boolean;
      projectIdOverride?: string;
    }) => {
      const targetProj = params.projectIdOverride || activeProjectId;
      if (!targetProj) return;
      fetch("/api/projects/changelog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: targetProj,
          fileId: params.fileId,
          fileName: params.fileName,
          actorName: currentUserName.trim() || "Penulis Utama",
          action: params.action,
          summary: params.summary,
          prevContent: params.prevContent,
          nextContent: params.nextContent,
          saveSnapshot: params.saveSnapshot ?? true,
        }),
      }).catch(() => {});
    },
    [activeProjectId, currentUserName]
  );

  const [theme, setTheme] = useState<ThemeMode>(themeOverride ?? "warm-light");
  useEffect(() => {
    if (themeOverride) setTheme(themeOverride);
  }, [themeOverride]);
  const [paneOrder, setPaneOrder] = useState<PaneId[]>(DEFAULT_PANE_ORDER);
  const [paneWidths, setPaneWidths] =
    useState<Record<PaneId, number>>(DEFAULT_PANE_WIDTHS);
  const [splitRatio, setSplitRatio] = useState<number>(50);
  const [isResizingPanes, setIsResizingPanes] = useState(false);

  const [latexFiles, setLatexFiles] =
    useState<ProjectFile[]>(DEFAULT_LATEX_FILES);
  const [latexFolders, setLatexFolders] = useState<string[]>([]);
  const [referencePdfs, setReferencePdfs] = useState<ProjectFile[]>([]);
  const [pdfFolders, setPdfFolders] = useState<string[]>([]);

  const [sidebarSection, setSidebarSection] =
    useState<SidebarSection>("latex");
  const [sidebarVisible, setSidebarVisible] = useState<boolean>(true);
  const [editorPaperMode, setEditorPaperMode] = useState<"light" | "dark">(
    "light"
  );
  const [activeCursorLine, setActiveCursorLine] = useState<number>(1);
  const [editorCommand, setEditorCommand] =
    useState<EditorCommandRequest | null>(null);
  const [openTopMenu, setOpenTopMenu] = useState<
    "file" | "edit" | "insert" | "view" | "format" | "help" | "layout" | null
  >(null);
  const topMenuBarRef = useRef<HTMLDivElement>(null);

  const dispatchEditorCommand = useCallback(
    (type: EditorCommandType, text?: string) => {
      setOpenTopMenu(null);
      setEditorCommand({ type, text, timestamp: Date.now() });
    },
    []
  );

  useEffect(() => {
    if (!openTopMenu) return;
    const onOutside = (e: MouseEvent) => {
      if (
        topMenuBarRef.current &&
        !topMenuBarRef.current.contains(e.target as Node)
      ) {
        setOpenTopMenu(null);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [openTopMenu]);

  const [openTabIds, setOpenTabIds] = useState<string[]>([
    "file-main-tex",
    "file-refs-bib",
  ]);
  const [activeEditorFileId, setActiveEditorFileId] =
    useState<string>("file-main-tex");
  const [lastActiveTexId, setLastActiveTexId] =
    useState<string>("file-main-tex");

  const [selectedPdfId, setSelectedPdfId] = useState<string | null>(null);
  const [rightPaneMode, setRightPaneMode] = useState<RightPaneMode>("compiled");

  const [compiledPdfUrl, setCompiledPdfUrl] = useState<string | null>(null);
  const [compiledFromFileName, setCompiledFromFileName] = useState<
    string | null
  >(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileNotice, setCompileNotice] = useState<string | null>(null);
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [fastCompileMode, setFastCompileMode] = useState<boolean>(false);
  const [lastCompileStats, setLastCompileStats] = useState<{
    ms: number;
    cached: boolean;
    fast: boolean;
  } | null>(null);
  const clientCompileCacheRef = useRef<Map<string, Blob>>(new Map());
  const [mainDocumentFileId, setMainDocumentFileId] =
    useState<string>("file-main-tex");

  const [isAutoMatching, setIsAutoMatching] = useState<boolean>(false);
  const [autoMatchSummary, setAutoMatchSummary] = useState<string | null>(null);

  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [verification, setVerification] =
    useState<CitationVerifyResponse | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(
    null
  );
  const [targetNavigation, setTargetNavigation] =
    useState<EditorJumpLocation | null>(null);

  const workspaceRowRef = useRef<HTMLDivElement>(null);

  const applyLoadedWorkspace = useCallback(
    (
      projId: string,
      projName: string,
      projects: ProjectSummary[],
      st: PersistedWorkspaceState | null
    ) => {
      setActiveProjectId(projId);
      setActiveProjectName(projName);
      setProjectsList(projects);
      try {
        window.localStorage.setItem("citetrace_active_project_id", projId);
        if (projId && projId !== "default") {
          const url = new URL(window.location.href);
          if (url.searchParams.get("project") !== projId) {
            url.searchParams.set("project", projId);
            window.history.replaceState({}, "", url.toString());
          }
        }
      } catch {
        // Ignore storage / history errors
      }
      setCompiledPdfUrl(null);
      setCompiledFromFileName(null);
      setCompileError(null);
      setVerification(null);
      setVerificationError(null);

      if (st) {
        const loadedPersistedAssets = new Set<string>();
        for (const f of st.latexFiles ?? []) {
          if (
            (f.kind === "image" || f.kind === "asset-pdf") &&
            f.assetUrl &&
            !f.assetUrl.startsWith("blob:")
          ) {
            loadedPersistedAssets.add(f.id);
          }
        }
        persistedAssetIdsRef.current = loadedPersistedAssets;
        setProjectFolderPath(st.projectFolderPath ?? null);
        setPdfFolderPath(st.pdfFolderPath ?? null);
        setIsDiskSyncing(false);
        setLastDiskSyncTime(null);
        setLatexFiles(st.latexFiles ?? DEFAULT_LATEX_FILES);
        setLatexFolders(st.latexFolders ?? []);
        const loadedPdfs = st.referencePdfs ?? [];
        setReferencePdfs(loadedPdfs);
        setPdfFolders(st.pdfFolders ?? []);

        // Restore any PDFs that lack a live cloud URL from browser IndexedDB after Hard Refresh
        if (loadedPdfs.length > 0 && typeof window !== "undefined") {
          Promise.all(
            loadedPdfs.map(async (p) => {
              if (p.pdfUrl && !p.pdfUrl.startsWith("blob:") && !p.pdfUrl.startsWith("idb://")) {
                return p;
              }
              const blob = await loadPdfBlobFromIdb(projId, p.name);
              if (blob) {
                return { ...p, pdfUrl: URL.createObjectURL(blob) };
              }
              return p;
            })
          )
            .then((hydrated) => {
              setReferencePdfs((curr) =>
                curr.map((item) => {
                  const match = hydrated.find((h) => h.id === item.id);
                  return match && match.pdfUrl && !item.pdfUrl ? match : item;
                })
              );
            })
            .catch(() => {});
        }
        const loadedLatex = st.latexFiles ?? DEFAULT_LATEX_FILES;
        const resolveFileId = (
          candidateId?: string | null,
          candidateName?: string | null
        ): string | null => {
          if (candidateId) {
            const byExact = loadedLatex.find((f) => f.id === candidateId);
            if (byExact) return byExact.id;
            const byPrefixed = loadedLatex.find(
              (f) =>
                f.id === `${projId}__${candidateId}` ||
                f.id.endsWith(`__${candidateId}`)
            );
            if (byPrefixed) return byPrefixed.id;
          }
          if (candidateName) {
            const byName = loadedLatex.find(
              (f) => f.name.toLowerCase() === candidateName.toLowerCase()
            );
            if (byName) return byName.id;
          }
          return null;
        };

        // Restore last active tab & open tabs for this specific project from localStorage
        let savedSession: {
          activeEditorFileId?: string;
          activeEditorFileName?: string;
          lastActiveTexId?: string;
          lastActiveTexName?: string;
          openTabIds?: string[];
          selectedPdfId?: string | null;
        } | null = null;
        try {
          const rawSess = window.localStorage.getItem(
            `citetrace_editor_session_${projId}`
          );
          if (rawSess) savedSession = JSON.parse(rawSess);
        } catch {
          // Ignore storage errors
        }

        const resolvedMainId =
          resolveFileId(st.mainDocumentFileId) ??
          loadedLatex.find(
            (f) =>
              f.kind === "tex" &&
              f.content &&
              /\\documentclass\b/.test(f.content)
          )?.id ??
          loadedLatex.find((f) => f.kind === "tex")?.id ??
          loadedLatex[0]?.id ??
          "file-main-tex";

        const resolvedActiveId =
          resolveFileId(
            savedSession?.activeEditorFileId,
            savedSession?.activeEditorFileName
          ) ??
          resolveFileId(st.activeEditorFileId) ??
          resolvedMainId;

        const resolvedLastTexId =
          resolveFileId(
            savedSession?.lastActiveTexId,
            savedSession?.lastActiveTexName
          ) ??
          resolveFileId(st.lastActiveTexId) ??
          resolvedMainId;

        const candidateTabs =
          savedSession?.openTabIds && savedSession.openTabIds.length > 0
            ? savedSession.openTabIds
            : st.openTabIds ?? [];
        const resolvedTabs = Array.from(
          new Set(
            candidateTabs
              .map((tid) => resolveFileId(tid))
              .filter((tid): tid is string => Boolean(tid))
          )
        );
        if (resolvedActiveId && !resolvedTabs.includes(resolvedActiveId)) {
          resolvedTabs.unshift(resolvedActiveId);
        }
        if (resolvedTabs.length === 0 && loadedLatex.length > 0) {
          resolvedTabs.push(
            ...loadedLatex
              .filter((f) => f.kind === "tex" || f.kind === "bib")
              .slice(0, 5)
              .map((f) => f.id)
          );
        }

        const resolvedSelectedPdfId =
          savedSession?.selectedPdfId &&
          loadedPdfs.some((p) => p.id === savedSession?.selectedPdfId)
            ? savedSession.selectedPdfId
            : st.selectedPdfId ?? loadedPdfs[0]?.id ?? null;

        setOpenTabIds(resolvedTabs);
        setActiveEditorFileId(resolvedActiveId);
        setLastActiveTexId(resolvedLastTexId);
        setMainDocumentFileId(resolvedMainId);
        setSelectedPdfId(resolvedSelectedPdfId);
        if (st.theme && !themeOverride) setTheme(st.theme);
        if (st.paneOrder && st.paneOrder.length === 3) {
          setPaneOrder(st.paneOrder);
        }
        if (st.paneWidths) setPaneWidths(st.paneWidths);
        if (typeof st.splitRatio === "number") setSplitRatio(st.splitRatio);
      } else {
        setProjectFolderPath(null);
        setPdfFolderPath(null);
        setIsDiskSyncing(false);
        setLastDiskSyncTime(null);
        setLatexFiles(DEFAULT_LATEX_FILES);
        setLatexFolders([]);
        setReferencePdfs([]);
        setPdfFolders([]);
        setOpenTabIds(["file-main-tex", "file-refs-bib"]);
        setActiveEditorFileId("file-main-tex");
        setLastActiveTexId("file-main-tex");
        setMainDocumentFileId("file-main-tex");
        setSelectedPdfId(null);
      }
    },
    []
  );

  const loadWorkspaceInitial = useCallback(async () => {
    setWorkspaceLoadError(null);
    let targetProjectId: string | null = initialProjectId;
    if (!targetProjectId) {
      try {
        const urlParams = new URLSearchParams(window.location.search);
        targetProjectId =
          urlParams.get("project") ||
          window.localStorage.getItem("citetrace_active_project_id");
      } catch {
        // Ignore
      }
    }
    const query = targetProjectId
      ? `?projectId=${encodeURIComponent(targetProjectId)}`
      : "";

    let lastErr: string | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`/api/workspace${query}`, {
          cache: "no-store",
          headers: getWorkspaceHeaders(false),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            initialized: boolean;
            projectId: string;
            projectName: string;
            currentUserRole?: CollaboratorRole;
            projects: ProjectSummary[];
            state: PersistedWorkspaceState | null;
          };
          hasSuccessfulLoadRef.current = true;
          setCurrentUserRole(data.currentUserRole ?? "owner");
          applyLoadedWorkspace(
            data.projectId || targetProjectId || "default",
            data.projectName || "Proyek Utama",
            data.projects ?? [],
            data.initialized ? data.state : null
          );
          return true;
        }
        const errPayload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        lastErr =
          errPayload.error || `Gagal memuat proyek (HTTP ${res.status}).`;
      } catch (err) {
        lastErr =
          err instanceof Error
            ? err.message
            : "Gagal terhubung ke server workspace.";
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }

    // Never silently fall back to DEFAULT_LATEX_FILES (main.tex) and overwrite cloud data!
    setWorkspaceLoadError(
      lastErr || "Gagal memuat proyek. Silakan coba muat ulang."
    );
    return false;
  }, [applyLoadedWorkspace, getWorkspaceHeaders, initialProjectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadWorkspaceInitial();
      if (!cancelled) setIsHydrated(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [loadWorkspaceInitial]);

  // Persist current project's active editor tab & open tabs locally so Refresh always returns to the exact file
  useEffect(() => {
    if (!isHydrated || !hasSuccessfulLoadRef.current || !activeProjectId) return;
    if (activeProjectId === "default") return;
    try {
      const activeFileObj = latexFiles.find((f) => f.id === activeEditorFileId);
      const lastTexObj = latexFiles.find((f) => f.id === lastActiveTexId);
      window.localStorage.setItem(
        `citetrace_editor_session_${activeProjectId}`,
        JSON.stringify({
          activeEditorFileId,
          activeEditorFileName: activeFileObj?.name ?? null,
          lastActiveTexId,
          lastActiveTexName: lastTexObj?.name ?? null,
          openTabIds,
          selectedPdfId,
        })
      );
    } catch {
      // Ignore storage errors
    }
  }, [
    isHydrated,
    activeProjectId,
    activeEditorFileId,
    lastActiveTexId,
    openTabIds,
    selectedPdfId,
    latexFiles,
  ]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (
      !isHydrated ||
      !hasSuccessfulLoadRef.current ||
      workspaceLoadError ||
      isSwitchingProjectRef.current ||
      currentUserRole === "supervisor" ||
      currentUserRole === "viewer"
    ) {
      return;
    }

    const timer = setTimeout(async () => {
      if (isSwitchingProjectRef.current) return;
      setIsSavingState(true);
      try {
        const newlySentAssetIds: string[] = [];
        const optimizedLatexFiles = latexFiles.map(({ rawFile: _r, ...rest }) => {
          if (
            (rest.kind === "image" || rest.kind === "asset-pdf") &&
            rest.assetUrl &&
            rest.assetUrl.startsWith("data:")
          ) {
            if (persistedAssetIdsRef.current.has(rest.id)) {
              return { ...rest, assetUrl: "__KEEP_EXISTING__" };
            }
            newlySentAssetIds.push(rest.id);
          }
          return rest;
        });

        const payload: PersistedWorkspaceState = {
          projectId: activeProjectId,
          projectName: activeProjectName,
          projectFolderPath,
          pdfFolderPath,
          latexFiles: optimizedLatexFiles,
          latexFolders,
          referencePdfs: referencePdfs.map(({ rawFile: _raw, ...rest }) => rest),
          pdfFolders,
          openTabIds,
          activeEditorFileId,
          lastActiveTexId,
          mainDocumentFileId,
          selectedPdfId,
          theme,
          paneOrder,
          paneWidths,
          splitRatio,
        };
        const res = await fetch("/api/workspace", {
          method: "POST",
          headers: getWorkspaceHeaders(true),
          body: JSON.stringify({
            ...payload,
            ownerName: currentUserName,
          }),
        });
        if (res.ok) {
          newlySentAssetIds.forEach((id) =>
            persistedAssetIdsRef.current.add(id)
          );
          const saved = (await res.json()) as {
            projectId?: string;
            projects?: ProjectSummary[];
          };
          if (saved.projects) setProjectsList(saved.projects);
          if (saved.projectId && saved.projectId !== activeProjectId) {
            setActiveProjectId(saved.projectId);
            try {
              window.localStorage.setItem(
                "citetrace_active_project_id",
                saved.projectId
              );
            } catch {
              // Ignore
            }
          }
        }

        // Catat log perubahan teks secara berkala (tiap ~20 detik) jika ada file dirty
        if (dirtyLatexFileIdsRef.current.size > 0) {
          const nowMs = Date.now();
          if (nowMs - lastEditLogTimeRef.current >= 20000) {
            lastEditLogTimeRef.current = nowMs;
            for (const fid of Array.from(dirtyLatexFileIdsRef.current)) {
              const fileObj = latexFiles.find((f) => f.id === fid);
              if (!fileObj || typeof fileObj.content !== "string") continue;
              const prevText = lastLoggedContentRef.current.get(fid) ?? "";
              if (prevText !== fileObj.content) {
                lastLoggedContentRef.current.set(fid, fileObj.content);
                recordChangeLog({
                  action: "edit_file",
                  fileId: fileObj.id,
                  fileName: fileObj.name,
                  summary: `Memperbarui isi file ${fileObj.name}`,
                  prevContent: prevText,
                  nextContent: fileObj.content,
                  saveSnapshot: true,
                });
              }
            }
          }
        }

        // Sinkronkan HANYA file LaTeX yang benar-benar berubah (dirty) ke folder disk
        if (projectFolderPath && dirtyLatexFileIdsRef.current.size > 0) {
          const dirtyIds = new Set(dirtyLatexFileIdsRef.current);
          dirtyLatexFileIdsRef.current.clear();
          const dirtyFiles = latexFiles.filter((f) => dirtyIds.has(f.id));

          if (dirtyFiles.length > 0) {
            setIsDiskSyncing(true);
            try {
              await fetch("/api/workspace/disk-project/sync", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  projectPath: projectFolderPath,
                  folderPath: projectFolderPath,
                  action: "save-all",
                  files: dirtyFiles.map((f) => ({
                    name: f.name,
                    folder: f.folder,
                    content: f.content,
                    localPath: f.localPath,
                  })),
                }),
              });
              setLastDiskSyncTime(new Date());
            } finally {
              setIsDiskSyncing(false);
            }
          }
        }
      } catch {
        // Ignore transient write errors
      } finally {
        setIsSavingState(false);
      }
    }, 850);

    return () => clearTimeout(timer);
  }, [
    isHydrated,
    activeProjectId,
    activeProjectName,
    projectFolderPath,
    pdfFolderPath,
    latexFiles,
    latexFolders,
    referencePdfs,
    pdfFolders,
    openTabIds,
    activeEditorFileId,
    lastActiveTexId,
    mainDocumentFileId,
    selectedPdfId,
    theme,
    paneOrder,
    paneWidths,
    splitRatio,
  ]);

  // Helper untuk sinkronisasi seketika perubahan file/folder ke folder awal di disk
  const syncDiskAction = async (payload: Record<string, unknown>) => {
    if (!projectFolderPath) return;
    try {
      setIsDiskSyncing(true);
      await fetch("/api/workspace/disk-project/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectPath: projectFolderPath,
          folderPath: projectFolderPath,
          ...payload,
        }),
      });
      setLastDiskSyncTime(new Date());
    } catch {
      // Ignored
    } finally {
      setIsDiskSyncing(false);
    }
  };

  // Helper untuk sinkronisasi operasi PDF ke folder awal di disk
  const syncPdfDiskAction = async (payload: Record<string, unknown>) => {
    if (!pdfFolderPath) return;
    try {
      await fetch("/api/workspace/disk-pdf/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdfFolderPath,
          ...payload,
        }),
      });
    } catch {
      // Ignored
    }
  };

  // === Handlers Open / Switch / Create / Import / Export Project ===
  const handleOpenProject = async (targetProjectId: string) => {
    isSwitchingProjectRef.current = true;
    try {
      const res = await fetch(
        `/api/workspace?projectId=${encodeURIComponent(targetProjectId)}`,
        { cache: "no-store", headers: getWorkspaceHeaders(false) }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          initialized: boolean;
          projectId: string;
          projectName: string;
          currentUserRole?: CollaboratorRole;
          projects: ProjectSummary[];
          state: PersistedWorkspaceState | null;
        };
        hasSuccessfulLoadRef.current = true;
        setWorkspaceLoadError(null);
        setCurrentUserRole(data.currentUserRole ?? "owner");
        applyLoadedWorkspace(
          data.projectId,
          data.projectName,
          data.projects ?? [],
          data.initialized ? data.state : null
        );
      }
    } finally {
      setTimeout(() => {
        isSwitchingProjectRef.current = false;
      }, 80);
    }
  };

  const handleOpenDiskProject = async (
    folderPath: string
  ): Promise<void> => {
    isSwitchingProjectRef.current = true;
    try {
      const res = await fetch(
        `/api/workspace/disk-project?path=${encodeURIComponent(folderPath)}`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Gagal membuka folder proyek dari disk.");
        return;
      }
      const data = (await res.json()) as {
        success?: boolean;
        projectName?: string;
        projectFolderPath?: string;
        projectPath?: string;
        files?: ProjectFile[];
        latexFiles?: ProjectFile[];
        folders?: string[];
        latexFolders?: string[];
        mainDocumentFileId?: string | null;
      };

      const resolvedFolderPath =
        data.projectFolderPath || data.projectPath || folderPath;
      const newProjId = `disk-${Date.now()}`;
      const newProjName =
        data.projectName || resolvedFolderPath.split("/").pop() || "Folder LaTeX";

      let allFiles = (data.latexFiles || data.files || []) as ProjectFile[];
      const allFolders = (data.latexFolders || data.folders || []) as string[];

      // Jika folder kosong dari file LaTeX, otomatis inisialisasi main.tex template di folder tersebut
      if (allFiles.length === 0) {
        const templateStem = newProjName;
        const mainId = `file-disk-${Date.now()}`;
        const initialContent = NEW_TEX_TEMPLATE(templateStem);
        const initialMain: ProjectFile = {
          id: mainId,
          name: "main.tex",
          kind: "tex",
          content: initialContent,
          localPath: `${resolvedFolderPath}/main.tex`,
        };
        allFiles = [initialMain];

        // Tulis langsung main.tex ke disk
        fetch("/api/workspace/disk-project/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectPath: resolvedFolderPath,
            folderPath: resolvedFolderPath,
            action: "create-file",
            name: "main.tex",
            content: initialContent,
          }),
        }).catch(() => {});
      }

      setActiveProjectId(newProjId);
      setActiveProjectName(newProjName);
      setProjectFolderPath(resolvedFolderPath);
      try {
        window.localStorage.setItem("citetrace_active_project_id", newProjId);
        const url = new URL(window.location.href);
        url.searchParams.set("project", newProjId);
        window.history.replaceState({}, "", url.toString());
      } catch {
        // Ignore storage / history errors
      }
      setLatexFiles(allFiles);
      setLatexFolders(allFolders);
      setReferencePdfs([]);
      setPdfFolders([]);
      setCompiledPdfUrl(null);
      setCompiledFromFileName(null);
      setCompileError(null);
      setVerification(null);
      setVerificationError(null);

      const mainId =
        data.mainDocumentFileId ||
        allFiles.find((f) => f.name.toLowerCase() === "main.tex")?.id ||
        allFiles.find((f) => f.kind === "tex")?.id ||
        allFiles[0]?.id ||
        "file-main-tex";

      const openIds = allFiles
        .filter((f) => f.kind === "tex" || f.kind === "bib")
        .slice(0, 5)
        .map((f) => f.id);

      setOpenTabIds(openIds.length > 0 ? openIds : [mainId]);
      setActiveEditorFileId(mainId);
      setLastActiveTexId(mainId);
      setMainDocumentFileId(mainId);
      setSelectedPdfId(null);

      const payload: PersistedWorkspaceState = {
        projectId: newProjId,
        projectName: newProjName,
        projectFolderPath: resolvedFolderPath,
        pdfFolderPath: null,
        latexFiles: allFiles.map(({ rawFile: _r, ...rest }) => rest),
        latexFolders: allFolders,
        referencePdfs: [],
        pdfFolders: [],
        openTabIds: openIds.length > 0 ? openIds : [mainId],
        activeEditorFileId: mainId,
        lastActiveTexId: mainId,
        mainDocumentFileId: mainId,
        selectedPdfId: null,
        theme,
        paneOrder,
        paneWidths,
        splitRatio,
      };

      const saveRes = await fetch("/api/workspace", {
        method: "POST",
        headers: getWorkspaceHeaders(true),
        body: JSON.stringify({ ...payload, ownerName: currentUserName }),
      });
      if (saveRes.ok) {
        const saved = (await saveRes.json()) as { projects?: ProjectSummary[] };
        if (saved.projects) setProjectsList(saved.projects);
      }
      hasSuccessfulLoadRef.current = true;
      setWorkspaceLoadError(null);
    } catch {
      alert("Terjadi kesalahan saat memuat folder proyek dari disk.");
    } finally {
      setTimeout(() => {
        isSwitchingProjectRef.current = false;
      }, 80);
    }
  };

  const handleCreateNewProject = async (projectName: string) => {
    isSwitchingProjectRef.current = true;
    const newId = `proj_${getOrCreateClientUserId()}_${Date.now()}`;
    const mainId = `tex-${Date.now()}`;
    const bibId = `bib-${Date.now()}`;

    const freshFiles: ProjectFile[] = [
      {
        id: mainId,
        name: "main.tex",
        kind: "tex",
        content: NEW_TEX_TEMPLATE(projectName),
      },
      {
        id: bibId,
        name: "references.bib",
        kind: "bib",
        content: "% Daftar pustaka BibTeX\n",
      },
    ];

    const newState: PersistedWorkspaceState = {
      projectId: newId,
      projectName,
      latexFiles: freshFiles,
      latexFolders: [],
      referencePdfs: [],
      pdfFolders: [],
      openTabIds: [mainId, bibId],
      activeEditorFileId: mainId,
      lastActiveTexId: mainId,
      mainDocumentFileId: mainId,
      selectedPdfId: null,
      theme,
      paneOrder,
      paneWidths,
      splitRatio,
    };

    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: getWorkspaceHeaders(true),
        body: JSON.stringify({ ...newState, ownerName: currentUserName }),
      });
      const saved = res.ok
        ? ((await res.json()) as { projects?: ProjectSummary[] })
        : {};
      applyLoadedWorkspace(
        newId,
        projectName,
        saved.projects ?? projectsList,
        newState
      );
    } finally {
      setTimeout(() => {
        isSwitchingProjectRef.current = false;
      }, 80);
    }
  };

  const handleRenameProject = async (projectId: string, newName: string) => {
    if (projectId === activeProjectId) {
      setActiveProjectName(newName);
    }
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: getWorkspaceHeaders(true),
      body: JSON.stringify({
        action: "rename",
        targetProjectId: projectId,
        newName,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { projects?: ProjectSummary[] };
      if (data.projects) setProjectsList(data.projects);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: getWorkspaceHeaders(true),
      body: JSON.stringify({
        action: "delete",
        targetProjectId: projectId,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        activeProjectId?: string;
        projects?: ProjectSummary[];
      };
      if (data.projects) setProjectsList(data.projects);
      if (projectId === activeProjectId && data.activeProjectId) {
        await handleOpenProject(data.activeProjectId);
      }
    }
  };

  const handleImportLocalFolder = async (fileList: FileList) => {
    isSwitchingProjectRef.current = true;
    const rawFiles = Array.from(fileList);
    if (rawFiles.length === 0) {
      isSwitchingProjectRef.current = false;
      return;
    }

    const isCloudMode = process.env.NEXT_PUBLIC_APP_MODE === "cloud";
    if (isCloudMode) {
      try {
        const result = await uploadProjectFolderChunked({
          fileList,
          userId: getOrCreateClientUserId(),
          ownerName: currentUserName,
          theme,
        });
        applyLoadedWorkspace(
          result.projectId,
          result.projectName,
          result.projects ?? projectsList,
          result.state
        );
      } catch (err) {
        setCompileError(
          err instanceof Error ? err.message : "Gagal mengunggah folder proyek."
        );
      } finally {
        setTimeout(() => {
          isSwitchingProjectRef.current = false;
        }, 120);
      }
      return;
    }

    const firstRel =
      (rawFiles[0] as File & { webkitRelativePath?: string })
        .webkitRelativePath || "";
    const rootFolderName =
      firstRel.split("/")[0]?.trim() || `Folder Proyek ${Date.now()}`;
    const newId = `proj_${getOrCreateClientUserId()}_${Date.now()}`;

    const importedLatex: ProjectFile[] = [];
    const importedLatexFolders = new Set<string>();
    const importedPdfs: ProjectFile[] = [];
    const importedPdfFolders = new Set<string>();

    // 1. Proses .tex, .bib, .sty, .cls, dan gambar di dalam folder
    for (const raw of rawFiles) {
      const classified = classifyProjectFileKind(raw.name);
      if (!classified || classified === "asset-pdf") continue;

      const rel =
        (raw as File & { webkitRelativePath?: string }).webkitRelativePath ||
        raw.name;
      const segments = rel.split("/").filter(Boolean);
      const subFolder =
        segments.length > 2 ? segments.slice(1, -1).join("/") : undefined;
      if (subFolder) importedLatexFolders.add(subFolder);

      if (classified === "image") {
        const isCloudMode = process.env.NEXT_PUBLIC_APP_MODE === "cloud";
        let assetUrl = URL.createObjectURL(raw);
        let storedAssetName = "";
        if (isCloudMode) {
          // Persist images <= 1.5MB as data URLs so they survive hard-refresh & compile in cloud
          if (raw.size <= 1.5 * 1024 * 1024) {
            try {
              assetUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(raw);
              });
            } catch {
              // Keep blob URL
            }
          }
        } else {
          try {
            const form = new FormData();
            form.append("file", raw);
            form.append("projectId", newId);
            const aRes = await fetch("/api/workspace/asset", {
              method: "POST",
              body: form,
            });
            if (aRes.ok) {
              const saved = (await aRes.json()) as {
                assetUrl: string;
                storedAssetName: string;
              };
              assetUrl = saved.assetUrl;
              storedAssetName = saved.storedAssetName;
            }
          } catch {
            // Keep blob URL
          }
        }
        importedLatex.push({
          id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: raw.name,
          kind: "image",
          folder: subFolder,
          assetUrl,
          storedAssetName,
          sizeBytes: raw.size,
        });
      } else {
        const text = await raw.text();
        importedLatex.push({
          id: `latex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: raw.name,
          kind: classified,
          folder: subFolder,
          content: text,
          sizeBytes: raw.size,
        });
      }
    }

    const parsedBibFromFolder = parseBibEntries(
      importedLatex
        .filter((f) => f.kind === "bib")
        .map((f) => f.content ?? "")
        .join("\n\n")
    );

    // 2. Proses semua .pdf referensi di dalam folder tersebut
    for (const raw of rawFiles) {
      if (!raw.name.toLowerCase().endsWith(".pdf")) continue;
      const rel =
        (raw as File & { webkitRelativePath?: string }).webkitRelativePath ||
        raw.name;
      const segments = rel.split("/").filter(Boolean);
      const subFolder =
        segments.length > 2 ? segments.slice(1, -1).join("/") : undefined;
      if (subFolder) importedPdfFolders.add(subFolder);

      const matchedKey =
        matchPdfFilenameToBib(raw.name, parsedBibFromFolder) ??
        raw.name.replace(/\.pdf$/i, "");

      let persistentUrl = `/api/workspace/pdf/${encodeURIComponent(raw.name)}`;
      try {
        const diskForm = new FormData();
        diskForm.append("file", raw);
        const diskRes = await fetch("/api/workspace/pdf", {
          method: "POST",
          body: diskForm,
        });
        if (diskRes.ok) {
          const saved = (await diskRes.json()) as { pdfUrl: string };
          persistentUrl = saved.pdfUrl;
        }
      } catch {
        // Fallback
      }

      importedPdfs.push({
        id: `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: raw.name,
        kind: "pdf",
        folder: subFolder,
        pdfUrl: persistentUrl,
        citationKey: matchedKey,
        sizeBytes: raw.size,
      });
    }

    if (importedLatex.filter((f) => f.kind === "tex").length === 0) {
      importedLatex.unshift({
        id: `latex-${Date.now()}`,
        name: "main.tex",
        kind: "tex",
        content: NEW_TEX_TEMPLATE(rootFolderName),
      });
    }

    const primaryTex =
      importedLatex.find((f) => f.name.toLowerCase() === "main.tex") ??
      importedLatex.find((f) => f.kind === "tex") ??
      importedLatex[0];

    const openTabs = importedLatex
      .filter((f) => f.kind === "tex" || f.kind === "bib")
      .slice(0, 5)
      .map((f) => f.id);

    const newState: PersistedWorkspaceState = {
      projectId: newId,
      projectName: rootFolderName,
      latexFiles: importedLatex,
      latexFolders: Array.from(importedLatexFolders),
      referencePdfs: importedPdfs,
      pdfFolders: Array.from(importedPdfFolders),
      openTabIds: openTabs.length > 0 ? openTabs : [primaryTex.id],
      activeEditorFileId: primaryTex.id,
      lastActiveTexId: primaryTex.kind === "tex" ? primaryTex.id : "",
      mainDocumentFileId: primaryTex.id,
      selectedPdfId: importedPdfs[0]?.id ?? null,
      theme,
      paneOrder,
      paneWidths,
      splitRatio,
    };

    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: getWorkspaceHeaders(true),
        body: JSON.stringify({ ...newState, ownerName: currentUserName }),
      });
      const saved = res.ok
        ? ((await res.json()) as { projects?: ProjectSummary[] })
        : {};
      applyLoadedWorkspace(
        newId,
        rootFolderName,
        saved.projects ?? projectsList,
        newState
      );
    } finally {
      setTimeout(() => {
        isSwitchingProjectRef.current = false;
      }, 100);
    }
  };

  const handleExportProjectJson = async () => {
    const safeRoot =
      activeProjectName
        .trim()
        .replace(/[^a-zA-Z0-9_\- ]/g, "")
        .replace(/\s+/g, "_") || "citetrace_project";

    const entries: ZipEntryInput[] = [];

    // 1. Masukkan seluruh file proyek LaTeX (.tex, .bib, .sty, .cls, gambar, aset PDF) sesuai struktur folder project
    await Promise.all(
      latexFiles.map(async (file) => {
        const cleanFolder = file.folder?.replace(/^\/+|\/+$/g, "").trim();
        const relPath = cleanFolder
          ? `${safeRoot}/${cleanFolder}/${file.name}`
          : `${safeRoot}/${file.name}`;

        if (file.kind === "image" || file.kind === "asset-pdf") {
          const url = file.assetUrl;
          if (!url) return;
          try {
            const res = await fetch(url);
            if (res.ok) {
              const bytes = new Uint8Array(await res.arrayBuffer());
              entries.push({ path: relPath, data: bytes });
            }
          } catch {
            // Skip unreadable asset
          }
        } else {
          entries.push({ path: relPath, data: file.content ?? "" });
        }
      })
    );

    // 2. Masukkan seluruh file PDF referensi di dalam folder tersendiri (`pdf/`) beserta struktur subfolder-nya
    await Promise.all(
      referencePdfs.map(async (pdf) => {
        if (!pdf.pdfUrl) return;
        const cleanFolder = pdf.folder?.replace(/^\/+|\/+$/g, "").trim();
        const relPath = cleanFolder
          ? `${safeRoot}/pdf/${cleanFolder}/${pdf.name}`
          : `${safeRoot}/pdf/${pdf.name}`;
        try {
          const res = await fetch(pdf.pdfUrl);
          if (res.ok) {
            const bytes = new Uint8Array(await res.arrayBuffer());
            entries.push({ path: relPath, data: bytes });
          }
        } catch {
          // Skip unavailable PDF URL
        }
      })
    );

    // 3. Sertakan PDF hasil kompilasi terakhir (jika ada) di folder `output/`
    if (compiledPdfUrl) {
      try {
        const res = await fetch(compiledPdfUrl);
        if (res.ok) {
          const compiledStem = (compiledFromFileName || "main.tex").replace(
            /\.tex$/i,
            ""
          );
          const bytes = new Uint8Array(await res.arrayBuffer());
          entries.push({
            path: `${safeRoot}/output/${compiledStem}.pdf`,
            data: bytes,
          });
        }
      } catch {
        // Ignore
      }
    }

    // 4. Sertakan manifest JSON proyek agar bisa di-restore kapan saja
    const exportPayload: PersistedWorkspaceState = {
      projectId: activeProjectId,
      projectName: activeProjectName,
      latexFiles: latexFiles.map(({ rawFile: _r, ...rest }) => rest),
      latexFolders,
      referencePdfs: referencePdfs.map(({ rawFile: _r, ...rest }) => rest),
      pdfFolders,
      openTabIds,
      activeEditorFileId,
      lastActiveTexId,
      mainDocumentFileId,
      selectedPdfId,
      theme,
      paneOrder,
      paneWidths,
      splitRatio,
    };
    entries.push({
      path: `${safeRoot}/project.citetrace.json`,
      data: JSON.stringify(exportPayload, null, 2),
    });

    const zipBlob = createZipBlob(entries);
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeRoot}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleImportProjectJson = async (file: File) => {
    isSwitchingProjectRef.current = true;
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as PersistedWorkspaceState;
      const newId = `proj_${getOrCreateClientUserId()}_${Date.now()}`;
      const importedName =
        parsed.projectName || file.name.replace(/(\.citetrace)?\.json$/i, "");

      const newState: PersistedWorkspaceState = {
        ...parsed,
        projectId: newId,
        projectName: importedName,
      };

      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: getWorkspaceHeaders(true),
        body: JSON.stringify({ ...newState, ownerName: currentUserName }),
      });
      const saved = res.ok
        ? ((await res.json()) as { projects?: ProjectSummary[] })
        : {};
      applyLoadedWorkspace(
        newId,
        importedName,
        saved.projects ?? projectsList,
        newState
      );
    } catch {
      // Invalid JSON
    } finally {
      setTimeout(() => {
        isSwitchingProjectRef.current = false;
      }, 100);
    }
  };

  const combinedBibText = useMemo(() => {
    return latexFiles
      .filter((f) => f.kind === "bib" && f.content)
      .map((f) => f.content ?? "")
      .join("\n\n");
  }, [latexFiles]);

  const bibEntries = useMemo(
    () => parseBibEntries(combinedBibText),
    [combinedBibText]
  );

  const citationOccurrences = useMemo(
    () => findAllCitationsInProject(latexFiles),
    [latexFiles]
  );

  const runAutoMatchBib = useCallback(
    async (showBanner = false) => {
      if (!combinedBibText.trim() || referencePdfs.length === 0) return;

      if (showBanner) setIsAutoMatching(true);

      const localMatches: Record<string, string> = {};
      for (const pdf of referencePdfs) {
        const matched = matchPdfFilenameToBib(pdf.name, bibEntries);
        if (matched) localMatches[pdf.name] = matched;
      }

      let backendMatches: Record<string, string> = {};
      try {
        const res = await fetch(`/api/references/auto-match`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bib_content: combinedBibText,
            pdf_items: referencePdfs.map((p) => ({
              name: p.name,
              local_path: p.localPath ?? null,
            })),
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            pdf_to_key?: Record<string, string>;
          };
          backendMatches = data.pdf_to_key ?? {};
        }
      } catch {
        // Fallback local matches
      }

      const mergedMap = { ...localMatches, ...backendMatches };
      const matchedCount = Object.keys(mergedMap).length;

      if (matchedCount > 0) {
        setReferencePdfs((prev) =>
          prev.map((pdf) => {
            const matchedKey =
              mergedMap[pdf.name] ??
              (pdf.localPath ? mergedMap[pdf.localPath] : undefined);
            if (!matchedKey) return pdf;
            return {
              ...pdf,
              citationKey: matchedKey,
              autoMatched: true,
            };
          })
        );
      }

      if (showBanner) {
        setAutoMatchSummary(
          matchedCount > 0
            ? `${matchedCount} dari ${referencePdfs.length} PDF dicocokkan ke daftar pustaka .bib.`
            : "Belum ditemukan kecocokan judul/penulis antara PDF dan entri .bib."
        );
        setIsAutoMatching(false);
        setTimeout(() => setAutoMatchSummary(null), 5000);
      }
    },
    [combinedBibText, referencePdfs, bibEntries]
  );

  const pdfCount = referencePdfs.length;
  useEffect(() => {
    if (!isHydrated || pdfCount === 0 || !combinedBibText.trim()) return;
    const timer = setTimeout(() => {
      runAutoMatchBib(false);
    }, 650);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHydrated, combinedBibText, pdfCount]);

  const openTabs = useMemo(() => {
    return openTabIds
      .map((id) => latexFiles.find((f) => f.id === id))
      .filter((f): f is ProjectFile => Boolean(f));
  }, [openTabIds, latexFiles]);

  const activeEditorFile = useMemo(() => {
    if (!activeEditorFileId) return openTabs[0] ?? null;
    return (
      latexFiles.find((f) => f.id === activeEditorFileId) ?? openTabs[0] ?? null
    );
  }, [latexFiles, activeEditorFileId, openTabs]);

  const compileTargetFile = useMemo(() => {
    if (activeEditorFile?.kind === "tex") return activeEditorFile;
    const lastTex = openTabs.find(
      (f) => f.id === lastActiveTexId && f.kind === "tex"
    );
    if (lastTex) return lastTex;
    return (
      openTabs.find((f) => f.kind === "tex") ??
      latexFiles.find((f) => f.kind === "tex") ??
      null
    );
  }, [activeEditorFile, openTabs, lastActiveTexId, latexFiles]);

  const mainDocumentFile = useMemo(() => {
    // 1. Dokumen yang diset eksplisit oleh user
    if (mainDocumentFileId) {
      const found = latexFiles.find(
        (f) => f.id === mainDocumentFileId && f.kind === "tex"
      );
      if (found) return found;
    }
    // 2. File bernama main.tex
    const mainNamed = latexFiles.find(
      (f) => f.kind === "tex" && f.name.toLowerCase() === "main.tex"
    );
    if (mainNamed) return mainNamed;

    // 3. File yang memiliki \documentclass
    const docClassFile = latexFiles.find(
      (f) => f.kind === "tex" && f.content && /\\documentclass\b/.test(f.content)
    );
    if (docClassFile) return docClassFile;

    // 4. File .tex pertama di proyek
    return latexFiles.find((f) => f.kind === "tex") ?? null;
  }, [latexFiles, mainDocumentFileId]);

  const handleSetMainDocument = (fileId: string) => {
    const target = latexFiles.find((f) => f.id === fileId && f.kind === "tex");
    if (!target) return;
    setMainDocumentFileId(fileId);
    setCompileNotice(
      `Dokumen utama disetel ke '${target.name}'. Jika kompilasi file aktif mengalami error, sistem otomatis beralih mengompilasi file ini.`
    );
  };

  const activeSourcePdf = useMemo(() => {
    if (selectedPdfId) {
      return referencePdfs.find((f) => f.id === selectedPdfId) ?? null;
    }
    return referencePdfs[0] ?? null;
  }, [referencePdfs, selectedPdfId]);

  const movePane = (paneId: PaneId, direction: -1 | 1) => {
    setPaneOrder((prev) => {
      const idx = prev.indexOf(paneId);
      const targetIdx = idx + direction;
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[targetIdx]] = [copy[targetIdx], copy[idx]];
      return copy;
    });
  };

  const startPaneResize = (dividerIndex: number, e: React.MouseEvent) => {
    e.preventDefault();
    const leftId = paneOrder[dividerIndex];
    const rightId = paneOrder[dividerIndex + 1];
    if (!leftId || !rightId || !workspaceRowRef.current) return;

    const startX = e.clientX;
    const rowWidth = workspaceRowRef.current.getBoundingClientRect().width;
    const startLeftW = paneWidths[leftId];
    const startRightW = paneWidths[rightId];
    const combined = startLeftW + startRightW;

    setIsResizingPanes(true);

    const onMouseMove = (moveEvt: MouseEvent) => {
      const deltaPct =
        ((moveEvt.clientX - startX) / Math.max(rowWidth, 1)) * 100;
      const minLeft = MIN_PANE_PCT[leftId];
      const minRight = MIN_PANE_PCT[rightId];

      let nextLeft = startLeftW + deltaPct;
      nextLeft = Math.max(minLeft, Math.min(combined - minRight, nextLeft));
      const nextRight = combined - nextLeft;

      setPaneWidths((prev) => ({
        ...prev,
        [leftId]: +nextLeft.toFixed(2),
        [rightId]: +nextRight.toFixed(2),
      }));
    };

    const onMouseUp = () => {
      setIsResizingPanes(false);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const resetLayout = () => {
    setPaneOrder(DEFAULT_PANE_ORDER);
    setPaneWidths(DEFAULT_PANE_WIDTHS);
    setSplitRatio(50);
  };

  // === Handlers File, Gambar, Aset PDF & Folder Proyek LaTeX ===
  const activateLatexTab = (file: ProjectFile) => {
    setOpenTabIds((prev) => (prev.includes(file.id) ? prev : [...prev, file.id]));
    setActiveEditorFileId(file.id);
    if (file.kind === "tex") setLastActiveTexId(file.id);
  };

  const handleSelectTab = (fileId: string) => {
    const found = latexFiles.find((f) => f.id === fileId);
    if (!found) return;
    setActiveEditorFileId(found.id);
    if (found.kind === "tex") setLastActiveTexId(found.id);
  };

  const handleCloseTab = (fileId: string) => {
    setOpenTabIds((prev) => {
      const next = prev.filter((id) => id !== fileId);
      if (activeEditorFileId === fileId) {
        const nextActive = next[next.length - 1] ?? "";
        setActiveEditorFileId(nextActive);
        const nextFile = latexFiles.find((f) => f.id === nextActive);
        if (nextFile?.kind === "tex") setLastActiveTexId(nextFile.id);
      }
      return next;
    });
  };

  const handleChangeContent = (fileId: string, value: string) => {
    dirtyLatexFileIdsRef.current.add(fileId);
    setLatexFiles((prev) =>
      prev.map((f) => (f.id === fileId ? { ...f, content: value } : f))
    );
  };

  const handleCreateLatexFile = (filename: string, folder?: string) => {
    const kind: FileKind = filename.toLowerCase().endsWith(".bib")
      ? "bib"
      : "tex";
    const id = `latex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const stem = filename.replace(/\.(tex|bib)$/i, "");
    const localPath = projectFolderPath
      ? folder
        ? `${projectFolderPath}/${folder}/${filename}`
        : `${projectFolderPath}/${filename}`
      : undefined;

    const newFile: ProjectFile = {
      id,
      name: filename,
      kind,
      folder: folder || undefined,
      localPath,
      content:
        kind === "tex"
          ? NEW_TEX_TEMPLATE(stem)
          : "% Tambahkan referensi BibTeX di sini\n",
    };

    setLatexFiles((prev) => [...prev, newFile]);
    setOpenTabIds((prev) => [...prev, id]);
    setActiveEditorFileId(id);
    if (kind === "tex") setLastActiveTexId(id);

    syncDiskAction({
      action: "create-file",
      name: filename,
      fileName: filename,
      folder: folder || undefined,
      content: newFile.content,
    });

    lastLoggedContentRef.current.set(id, newFile.content ?? "");
    recordChangeLog({
      action: "create_file",
      fileId: id,
      fileName: filename,
      summary: `Membuat file baru ${folder ? `${folder}/` : ""}${filename}`,
      prevContent: "",
      nextContent: newFile.content ?? "",
      saveSnapshot: true,
    });
  };

  const handleQuickCreateUntitledTex = () => {
    let idx = latexFiles.filter((f) => f.kind === "tex").length + 1;
    let candidate = `dokumen${idx}.tex`;
    while (
      latexFiles.some((f) => f.name.toLowerCase() === candidate.toLowerCase())
    ) {
      idx++;
      candidate = `dokumen${idx}.tex`;
    }
    handleCreateLatexFile(candidate);
  };

  const handleRenameLatexFile = (
    fileId: string,
    rawNewName: string
  ): string | null => {
    const target = latexFiles.find((f) => f.id === fileId);
    if (!target) return "File tidak ditemukan.";

    const cleaned = rawNewName.trim();
    if (!cleaned) return "Nama file tidak boleh kosong.";

    const origExtMatch = /\.[^.]+$/.exec(target.name);
    const origExt = origExtMatch ? origExtMatch[0] : ".tex";
    const hasExt = /\.[^.]+$/.test(cleaned);
    const finalName = hasExt ? cleaned : `${cleaned}${origExt}`;

    if (
      latexFiles.some(
        (f) => f.id !== fileId && f.name.toLowerCase() === finalName.toLowerCase()
      )
    ) {
      return `File '${finalName}' sudah digunakan.`;
    }

    // Jika file adalah aset biner (gambar/PDF), perbarui juga nama di disk
    if (target.storedAssetName) {
      const safeProj = activeProjectId.replace(/[^a-zA-Z0-9_-]/g, "");
      const newStoredName = `${safeProj}__${finalName}`;
      fetch(
        `/api/workspace/asset/${encodeURIComponent(target.storedAssetName)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ newStoredName }),
        }
      ).catch(() => {});

      const nextAssetUrl = `/api/workspace/asset/${encodeURIComponent(
        newStoredName
      )}`;
      setLatexFiles((prev) =>
        prev.map((f) =>
          f.id === fileId
            ? {
                ...f,
                name: finalName,
                storedAssetName: newStoredName,
                assetUrl: nextAssetUrl,
              }
            : f
        )
      );
      return null;
    }

    const nextKind = classifyProjectFileKind(finalName) ?? target.kind;
    setLatexFiles((prev) =>
      prev.map((f) =>
        f.id === fileId ? { ...f, name: finalName, kind: nextKind } : f
      )
    );

    syncDiskAction({
      action: "rename-file",
      oldName: target.name,
      newName: finalName,
      folder: target.folder,
    });

    return null;
  };

  const handleDeleteLatexFile = (fileId: string) => {
    const target = latexFiles.find((f) => f.id === fileId);
    if (target?.storedAssetName) {
      fetch(
        `/api/workspace/asset/${encodeURIComponent(target.storedAssetName)}`,
        { method: "DELETE" }
      ).catch(() => {});
    }

    if (target) {
      syncDiskAction({
        action: "delete-file",
        fileName: target.name,
        folder: target.folder,
      });
      recordChangeLog({
        action: "delete_file",
        fileId: target.id,
        fileName: target.name,
        summary: `Menghapus file ${target.name}`,
        saveSnapshot: false,
      });
    }

    const remaining = latexFiles.filter((f) => f.id !== fileId);
    setLatexFiles(remaining);

    const nextOpenIds = openTabIds.filter((id) => id !== fileId);
    setOpenTabIds(nextOpenIds);

    if (activeEditorFileId === fileId) {
      const fallbackId =
        nextOpenIds[nextOpenIds.length - 1] ?? remaining[0]?.id ?? "";
      setActiveEditorFileId(fallbackId);
      if (fallbackId && !nextOpenIds.includes(fallbackId)) {
        setOpenTabIds([fallbackId]);
      }
    }

    if (lastActiveTexId === fileId) {
      const nextTex = remaining.find((f) => f.kind === "tex");
      setLastActiveTexId(nextTex?.id ?? "");
    }

    if (mainDocumentFileId === fileId) {
      const nextMain = remaining.find((f) => f.kind === "tex");
      setMainDocumentFileId(nextMain?.id ?? "file-main-tex");
    }
  };

  const handleMoveLatexFile = (fileId: string, targetFolder: string) => {
    setLatexFiles((prev) =>
      prev.map((f) =>
        f.id === fileId ? { ...f, folder: targetFolder || undefined } : f
      )
    );
  };

  const handleCreateLatexFolder = (rawFolder: string): string | null => {
    const cleaned = rawFolder.trim();
    if (!cleaned) return "Nama folder tidak boleh kosong.";
    if (latexFolders.some((f) => f.toLowerCase() === cleaned.toLowerCase())) {
      return `Folder '${cleaned}' sudah ada.`;
    }
    setLatexFolders((prev) => [...prev, cleaned]);
    syncDiskAction({
      action: "create-folder",
      folderName: cleaned,
    });
    return null;
  };

  const handleRenameLatexFolder = (
    oldName: string,
    rawNewName: string
  ): string | null => {
    const cleaned = rawNewName.trim();
    if (!cleaned) return "Nama folder tidak boleh kosong.";
    if (
      latexFolders.some(
        (f) => f !== oldName && f.toLowerCase() === cleaned.toLowerCase()
      )
    ) {
      return `Folder '${cleaned}' sudah ada.`;
    }
    setLatexFolders((prev) => prev.map((f) => (f === oldName ? cleaned : f)));
    setLatexFiles((prev) =>
      prev.map((file) =>
        file.folder === oldName ? { ...file, folder: cleaned } : file
      )
    );
    syncDiskAction({
      action: "rename-folder",
      oldName,
      newName: cleaned,
    });
    return null;
  };

  const handleDeleteLatexFolder = (folderName: string) => {
    setLatexFolders((prev) => prev.filter((f) => f !== folderName));
    setLatexFiles((prev) =>
      prev.map((file) =>
        file.folder === folderName ? { ...file, folder: undefined } : file
      )
    );
    syncDiskAction({
      action: "delete-folder",
      folderName,
    });
  };

  // Mendukung upload .tex, .bib, .sty, .cls, Gambar (.png/.jpg/.svg/.eps), maupun Aset PDF (.pdf)
  const handleUploadLatexFiles = async (
    fileList: FileList,
    targetFolder?: string
  ) => {
    for (const raw of Array.from(fileList)) {
      const kind = classifyProjectFileKind(raw.name);
      if (!kind) continue;

      const lower = raw.name.toLowerCase();
      const existing = latexFiles.find((f) => f.name.toLowerCase() === lower);

      if (kind === "image" || kind === "asset-pdf") {
        const isCloudMode = process.env.NEXT_PUBLIC_APP_MODE === "cloud";
        let assetUrl = URL.createObjectURL(raw);
        let storedAssetName = "";
        if (isCloudMode) {
          if (raw.size <= 1.5 * 1024 * 1024) {
            try {
              assetUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(raw);
              });
            } catch {
              // Keep blob URL
            }
          }
        } else {
          try {
            const form = new FormData();
            form.append("file", raw);
            form.append("projectId", activeProjectId);
            const res = await fetch("/api/workspace/asset", {
              method: "POST",
              body: form,
            });
            if (res.ok) {
              const saved = (await res.json()) as {
                assetUrl: string;
                storedAssetName: string;
              };
              assetUrl = saved.assetUrl;
              storedAssetName = saved.storedAssetName;
            }
          } catch {
            // Fallback object URL
          }
        }

        if (existing) {
          const updated: ProjectFile = {
            ...existing,
            kind,
            folder: targetFolder ?? existing.folder,
            assetUrl,
            storedAssetName,
            sizeBytes: raw.size,
          };
          setLatexFiles((prev) =>
            prev.map((f) => (f.id === existing.id ? updated : f))
          );
          activateLatexTab(updated);
        } else {
          const id = `asset-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 7)}`;
          const newAsset: ProjectFile = {
            id,
            name: raw.name,
            kind,
            folder: targetFolder || undefined,
            assetUrl,
            storedAssetName,
            sizeBytes: raw.size,
          };
          setLatexFiles((prev) => [...prev, newAsset]);
          setOpenTabIds((prev) => [...prev, id]);
          setActiveEditorFileId(id);
        }
      } else {
        // File kode teks (.tex, .bib, .sty, .cls)
        const text = await raw.text();
        if (existing) {
          setLatexFiles((prev) =>
            prev.map((f) =>
              f.id === existing.id
                ? {
                    ...f,
                    content: text,
                    folder: targetFolder ?? f.folder,
                    sizeBytes: raw.size,
                  }
                : f
            )
          );
          activateLatexTab(existing);
        } else {
          const id = `latex-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 7)}`;
          const newFile: ProjectFile = {
            id,
            name: raw.name,
            kind,
            folder: targetFolder || undefined,
            content: text,
            sizeBytes: raw.size,
          };
          setLatexFiles((prev) => [...prev, newFile]);
          setOpenTabIds((prev) => [...prev, id]);
          setActiveEditorFileId(id);
          if (kind === "tex") setLastActiveTexId(id);
        }
      }
    }
  };

  // === Handlers File & Folder Referensi PDF ===
  const handleSelectPdf = (pdf: ProjectFile) => {
    setSelectedPdfId(pdf.id);
    setRightPaneMode((prev) => (prev === "compiled" ? "source" : prev));
  };

  /**
   * Persists an uploaded reference PDF across hard refreshes & devices:
   * 1) Always caches the binary Blob in browser IndexedDB (instant survival on hard refresh).
   * 2) Uploads to Supabase Storage (or local disk): direct FormData for <= 3.5 MB,
   *    or Signed Upload URL directly to Supabase Storage for > 3.5 MB (bypasses Vercel 4.5 MB limit).
   */
  const persistUploadedPdf = async (
    raw: File,
    projectId: string,
    matchedKey: string
  ): Promise<string> => {
    // 1. Always persist locally in IndexedDB for instant hard-refresh resilience
    await savePdfBlobToIdb(projectId, raw.name, raw);

    const isCloudMode = process.env.NEXT_PUBLIC_APP_MODE === "cloud";
    let persistentUrl = URL.createObjectURL(raw);

    // 2. Persist on server (Supabase Storage in cloud, or local disk in dev)
    try {
      if (isCloudMode && raw.size > 3.5 * 1024 * 1024) {
        // Large PDF (> 3.5 MB): direct browser -> Supabase Storage via Signed Upload URL
        const signRes = await fetch("/api/workspace/pdf", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "signed-upload",
            projectId,
            filename: raw.name,
          }),
        });
        if (signRes.ok) {
          const signed = (await signRes.json()) as {
            uploadUrl?: string;
            pdfUrl?: string;
          };
          if (signed.uploadUrl && signed.pdfUrl) {
            const putRes = await fetch(signed.uploadUrl, {
              method: "PUT",
              headers: {
                "Content-Type": "application/pdf",
                "x-upsert": "true",
              },
              body: raw,
            });
            if (putRes.ok) {
              persistentUrl = signed.pdfUrl;
            }
          }
        }
      } else {
        const diskForm = new FormData();
        diskForm.append("file", raw);
        diskForm.append("projectId", projectId);
        const diskRes = await fetch("/api/workspace/pdf", {
          method: "POST",
          body: diskForm,
        });
        if (diskRes.ok) {
          const saved = (await diskRes.json()) as { pdfUrl?: string };
          if (saved.pdfUrl) persistentUrl = saved.pdfUrl;
        }
      }
    } catch {
      // Keep blob URL; IndexedDB copy will transparently restore on hard refresh
    }

    if (!isCloudMode) {
      try {
        const formData = new FormData();
        formData.append("file", raw);
        formData.append("citation_key", matchedKey);
        fetch(`${NLP_BACKEND_URL}/api/references/upload`, {
          method: "POST",
          body: formData,
        }).catch(() => {});
      } catch {
        // Ignored
      }
    }

    return persistentUrl;
  };

  const handleUploadPdfFiles = async (
    fileList: FileList,
    targetFolder?: string
  ) => {
    const incomingPdfs = Array.from(fileList).filter((raw) =>
      raw.name.toLowerCase().endsWith(".pdf")
    );
    if (incomingPdfs.length === 0) return;

    const newEntries: ProjectFile[] = [];

    for (const raw of incomingPdfs) {
      const id = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const matchedKey =
        matchPdfFilenameToBib(raw.name, bibEntries) ??
        raw.name.replace(/\.pdf$/i, "");

      // Jika folder disk PDF aktif, simpan langsung file fisik ke folder disk awal
      if (pdfFolderPath) {
        try {
          const syncForm = new FormData();
          syncForm.append("file", raw);
          syncForm.append("pdfFolderPath", pdfFolderPath);
          if (targetFolder) syncForm.append("folder", targetFolder);
          if (matchedKey) syncForm.append("citation_key", matchedKey);

          const syncRes = await fetch("/api/workspace/disk-pdf/sync", {
            method: "POST",
            body: syncForm,
          });
          if (syncRes.ok) {
            const syncData = (await syncRes.json()) as {
              localPath: string;
            };
            const persistentUrl = `/api/workspace/local-pdf?path=${encodeURIComponent(
              syncData.localPath
            )}`;
            newEntries.push({
              id,
              name: raw.name,
              kind: "pdf",
              folder: targetFolder || undefined,
              localPath: syncData.localPath,
              pdfUrl: persistentUrl,
              citationKey: matchedKey,
              sizeBytes: raw.size,
            });
            continue;
          }
        } catch {
          // fallback jika request sync disk gagal
        }
      }

      const persistentUrl = await persistUploadedPdf(
        raw,
        activeProjectId,
        matchedKey
      );

      newEntries.push({
        id,
        name: raw.name,
        kind: "pdf",
        folder: targetFolder || undefined,
        pdfUrl: persistentUrl,
        citationKey: matchedKey,
        sizeBytes: raw.size,
      });
    }

    let mergedForSave: ProjectFile[] = [];
    setReferencePdfs((prev) => {
      const existingMap = new Map(prev.map((p) => [p.name.toLowerCase(), p]));
      for (const entry of newEntries) {
        const existing = existingMap.get(entry.name.toLowerCase());
        if (existing) {
          existingMap.set(entry.name.toLowerCase(), {
            ...entry,
            id: existing.id,
            folder: targetFolder ?? existing.folder,
          });
        } else {
          existingMap.set(entry.name.toLowerCase(), entry);
        }
      }
      mergedForSave = Array.from(existingMap.values());
      return mergedForSave;
    });

    // Immediately persist PDF metadata rows in Supabase (no waiting for autosave debounce!)
    if (newEntries.length > 0 && activeProjectId) {
      fetch("/api/workspace", {
        method: "POST",
        headers: getWorkspaceHeaders(true),
        body: JSON.stringify({
          action: "upsert_files",
          projectId: activeProjectId,
          files: newEntries.map(({ rawFile: _r, ...rest }) => rest),
        }),
      }).catch(() => {});
    }

    // Tetapkan dokumen aktif hanya SEKALI di akhir proses batch
    if (newEntries.length > 0) {
      setSelectedPdfId((prevSelected) => prevSelected || newEntries[0].id);
      setRightPaneMode((prev) => (prev === "compiled" ? "source" : prev));
    }
  };

  // Menghubungkan file PDF langsung dari folder lokal tanpa proses upload
  const handleConnectScannedPdfs = (
    files: ScannedPdfResult[],
    detectedFolders: string[],
    autoMatchBib: boolean,
    scannedFolderPath?: string
  ) => {
    if (files.length === 0) return;

    if (scannedFolderPath) {
      setPdfFolderPath(scannedFolderPath);
    }

    if (detectedFolders.length > 0) {
      setPdfFolders((prev) =>
        Array.from(new Set([...prev, ...detectedFolders]))
      );
    }

    const newProjectFiles: ProjectFile[] = [];
    const batchMapItems: {
      citation_key: string;
      pdf_filename: string;
      local_path: string;
    }[] = [];

    for (const item of files) {
      const id = `pdf-local-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 7)}`;
      const matchedKey =
        matchPdfFilenameToBib(item.name, bibEntries) ??
        item.name.replace(/\.pdf$/i, "");

      const persistentUrl = `/api/workspace/local-pdf?path=${encodeURIComponent(
        item.localPath
      )}`;

      if (matchedKey) {
        batchMapItems.push({
          citation_key: matchedKey,
          pdf_filename: item.name,
          local_path: item.localPath,
        });
      }

      newProjectFiles.push({
        id,
        name: item.name,
        kind: "pdf",
        folder: item.folder,
        localPath: item.localPath,
        pdfUrl: persistentUrl,
        citationKey: matchedKey,
        sizeBytes: item.sizeBytes,
      });
    }

    // Kirim pemetaan seluruh PDF dalam 1 request batch (menghindari N HTTP request storm)
    if (batchMapItems.length > 0) {
      fetch("/api/references/map-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: batchMapItems }),
      }).catch(() => {});
    }

    setReferencePdfs((prev) => {
      const map = new Map(prev.map((p) => [p.name.toLowerCase(), p]));
      for (const fresh of newProjectFiles) {
        map.set(fresh.name.toLowerCase(), fresh);
      }
      return Array.from(map.values());
    });

    if (newProjectFiles.length > 0) {
      setSelectedPdfId((prevSelected) => prevSelected || newProjectFiles[0].id);
      setRightPaneMode((prev) => (prev === "compiled" ? "source" : prev));
    }

    if (autoMatchBib) {
      setTimeout(() => {
        runAutoMatchBib(true);
      }, 350);
    }
  };

  const handleRescanPdfFolder = async () => {
    if (!pdfFolderPath) return;
    try {
      const res = await fetch("/api/workspace/scan-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderPath: pdfFolderPath }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          files: ScannedPdfResult[];
          detectedFolders: string[];
        };
        if (data.files && Array.isArray(data.files)) {
          handleConnectScannedPdfs(
            data.files,
            data.detectedFolders ?? [],
            true,
            pdfFolderPath
          );
        }
      }
    } catch {
      // Ignore rescan failure
    }
  };

  // Mengimpor folder lewat browser file dialog (webkitdirectory)
  const handleImportBrowserFolder = async (
    fileList: FileList,
    preserveCategories: boolean
  ) => {
    const rawFiles = Array.from(fileList).filter((f) =>
      f.name.toLowerCase().endsWith(".pdf")
    );
    if (rawFiles.length === 0) return;

    const detectedSubfolders = new Set<string>();
    const filesWithFolder: { file: File; subFolder?: string }[] = [];

    for (const raw of rawFiles) {
      const rel =
        (raw as File & { webkitRelativePath?: string }).webkitRelativePath ||
        raw.name;
      const parts = rel.split("/").filter(Boolean);
      const subFolder =
        parts.length > 2 && preserveCategories
          ? parts.slice(1, -1).join("/")
          : undefined;

      if (subFolder) {
        detectedSubfolders.add(subFolder);
      }
      filesWithFolder.push({ file: raw, subFolder });
    }

    if (detectedSubfolders.size > 0) {
      setPdfFolders((prev) =>
        Array.from(new Set([...prev, ...Array.from(detectedSubfolders)]))
      );
    }

    const newEntries: ProjectFile[] = [];

    for (const { file: raw, subFolder } of filesWithFolder) {
      const id = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const matchedKey =
        matchPdfFilenameToBib(raw.name, bibEntries) ??
        raw.name.replace(/\.pdf$/i, "");

      const persistentUrl = await persistUploadedPdf(
        raw,
        activeProjectId,
        matchedKey
      );

      newEntries.push({
        id,
        name: raw.name,
        kind: "pdf",
        folder: subFolder,
        pdfUrl: persistentUrl,
        citationKey: matchedKey,
        sizeBytes: raw.size,
      });
    }

    setReferencePdfs((prev) => {
      const existingMap = new Map(prev.map((p) => [p.name.toLowerCase(), p]));
      for (const entry of newEntries) {
        const existing = existingMap.get(entry.name.toLowerCase());
        if (existing) {
          existingMap.set(entry.name.toLowerCase(), {
            ...entry,
            id: existing.id,
            folder: entry.folder ?? existing.folder,
          });
        } else {
          existingMap.set(entry.name.toLowerCase(), entry);
        }
      }
      return Array.from(existingMap.values());
    });

    if (newEntries.length > 0 && activeProjectId) {
      fetch("/api/workspace", {
        method: "POST",
        headers: getWorkspaceHeaders(true),
        body: JSON.stringify({
          action: "upsert_files",
          projectId: activeProjectId,
          files: newEntries.map(({ rawFile: _r, ...rest }) => rest),
        }),
      }).catch(() => {});
    }

    if (newEntries.length > 0) {
      setSelectedPdfId((prevSelected) => prevSelected || newEntries[0].id);
      setRightPaneMode((prev) => (prev === "compiled" ? "source" : prev));
    }
  };

  const handleUpdatePdfCitationKey = async (
    fileId: string,
    citationKey: string
  ) => {
    const targetPdf = referencePdfs.find((f) => f.id === fileId);
    setReferencePdfs((prev) =>
      prev.map((f) =>
        f.id === fileId ? { ...f, citationKey, autoMatched: false } : f
      )
    );

    if (targetPdf && citationKey.trim()) {
      try {
        const formData = new FormData();
        formData.append("citation_key", citationKey.trim());
        formData.append("pdf_filename", targetPdf.name);
        if (targetPdf.localPath) {
          formData.append("local_path", targetPdf.localPath);
        }
        await fetch(`/api/references/map`, {
          method: "POST",
          body: formData,
        });
      } catch {
        // Non-fatal
      }
    }
  };

  const handleRenamePdfFile = async (
    fileId: string,
    rawNewName: string
  ): Promise<string | null> => {
    const target = referencePdfs.find((f) => f.id === fileId);
    if (!target) return "PDF tidak ditemukan.";

    const cleaned = rawNewName.trim();
    if (!cleaned) return "Nama PDF tidak boleh kosong.";

    const finalName = cleaned.toLowerCase().endsWith(".pdf")
      ? cleaned
      : `${cleaned}.pdf`;

    if (
      referencePdfs.some(
        (p) => p.id !== fileId && p.name.toLowerCase() === finalName.toLowerCase()
      )
    ) {
      return `PDF '${finalName}' sudah ada.`;
    }

    if (target.localPath || pdfFolderPath) {
      syncPdfDiskAction({
        action: "rename-file",
        oldName: target.name,
        newName: finalName,
        folder: target.folder,
        localPath: target.localPath,
        citationKey: target.citationKey,
      });
    }

    await fetch(`/api/workspace/pdf/${encodeURIComponent(target.name)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newName: finalName }),
    }).catch(() => {});

    try {
      const formData = new FormData();
      formData.append("old_filename", target.name);
      formData.append("new_filename", finalName);
      await fetch(`${NLP_BACKEND_URL}/api/references/rename`, {
        method: "POST",
        body: formData,
      });
    } catch {
      // Ignore
    }

    const nextLocalPath = target.localPath
      ? target.localPath.replace(target.name, finalName)
      : undefined;

    const nextUrl = nextLocalPath
      ? `/api/workspace/local-pdf?path=${encodeURIComponent(nextLocalPath)}`
      : `/api/workspace/pdf/${encodeURIComponent(finalName)}`;

    setReferencePdfs((prev) =>
      prev.map((p) =>
        p.id === fileId
          ? {
              ...p,
              name: finalName,
              localPath: nextLocalPath,
              pdfUrl: nextUrl,
            }
          : p
      )
    );
    return null;
  };

  const handleDeletePdfFile = async (fileId: string) => {
    const target = referencePdfs.find((p) => p.id === fileId);
    const remaining = referencePdfs.filter((p) => p.id !== fileId);
    setReferencePdfs(remaining);

    if (selectedPdfId === fileId) {
      setSelectedPdfId(remaining[0]?.id ?? null);
    }
    if (verification && target && verification.pdf_filename === target.name) {
      setVerification(null);
    }

    if (target) {
      if (target.localPath || pdfFolderPath) {
        syncPdfDiskAction({
          action: "delete-file",
          name: target.name,
          folder: target.folder,
          localPath: target.localPath,
        });
      }

      await deletePdfBlobFromIdb(activeProjectId, target.name);
      await fetch(
        `/api/workspace/pdf/${encodeURIComponent(
          target.name
        )}?projectId=${encodeURIComponent(activeProjectId)}`,
        {
          method: "DELETE",
        }
      ).catch(() => {});
      await fetch(
        `${NLP_BACKEND_URL}/api/references/pdf/${encodeURIComponent(
          target.name
        )}`,
        { method: "DELETE" }
      ).catch(() => {});
    }
  };

  const handleMovePdfFile = (fileId: string, targetFolder: string) => {
    const target = referencePdfs.find((p) => p.id === fileId);
    if (target && (target.localPath || pdfFolderPath)) {
      syncPdfDiskAction({
        action: "move-file",
        name: target.name,
        oldFolder: target.folder,
        newFolder: targetFolder || undefined,
        localPath: target.localPath,
      });
    }

    setReferencePdfs((prev) =>
      prev.map((p) => {
        if (p.id !== fileId) return p;
        const newLocalPath =
          pdfFolderPath && p.localPath
            ? targetFolder
              ? `${pdfFolderPath}/${targetFolder}/${p.name}`
              : `${pdfFolderPath}/${p.name}`
            : p.localPath;
        return {
          ...p,
          folder: targetFolder || undefined,
          localPath: newLocalPath,
          pdfUrl: newLocalPath
            ? `/api/workspace/local-pdf?path=${encodeURIComponent(newLocalPath)}`
            : p.pdfUrl,
        };
      })
    );
  };

  const handleCreatePdfFolder = (rawFolder: string): string | null => {
    const cleaned = rawFolder.trim();
    if (!cleaned) return "Nama kategori tidak boleh kosong.";
    if (pdfFolders.some((f) => f.toLowerCase() === cleaned.toLowerCase())) {
      return `Kategori '${cleaned}' sudah ada.`;
    }
    setPdfFolders((prev) => [...prev, cleaned]);
    syncPdfDiskAction({
      action: "create-folder",
      folderName: cleaned,
    });
    return null;
  };

  const handleRenamePdfFolder = (
    oldName: string,
    rawNewName: string
  ): string | null => {
    const cleaned = rawNewName.trim();
    if (!cleaned) return "Nama kategori tidak boleh kosong.";
    if (
      pdfFolders.some(
        (f) => f !== oldName && f.toLowerCase() === cleaned.toLowerCase()
      )
    ) {
      return `Kategori '${cleaned}' sudah ada.`;
    }
    setPdfFolders((prev) => prev.map((f) => (f === oldName ? cleaned : f)));
    setReferencePdfs((prev) =>
      prev.map((pdf) =>
        pdf.folder === oldName ? { ...pdf, folder: cleaned } : pdf
      )
    );
    syncPdfDiskAction({
      action: "rename-folder",
      oldFolder: oldName,
      newFolder: cleaned,
    });
    return null;
  };

  const handleDeletePdfFolder = (folderName: string) => {
    setPdfFolders((prev) => prev.filter((f) => f !== folderName));
    setReferencePdfs((prev) =>
      prev.map((pdf) =>
        pdf.folder === folderName ? { ...pdf, folder: undefined } : pdf
      )
    );
    syncPdfDiskAction({
      action: "delete-folder",
      folderName,
    });
  };

  const executeCompile = async (
    target: ProjectFile,
    fastModeOverride?: boolean
  ) => {
    const useFastMode =
      typeof fastModeOverride === "boolean"
        ? fastModeOverride
        : fastCompileMode;
    const isCloudMode = process.env.NEXT_PUBLIC_APP_MODE === "cloud";
    const t0 = performance.now();

    // Instant client-side compile cache (0 ms, 0 network requests when code is unchanged!)
    const cacheSig = [
      activeProjectId,
      target.id,
      useFastMode ? "fast" : "full",
      target.content ?? "",
      ...latexFiles
        .filter((f) => f.id !== target.id)
        .map((f) =>
          f.kind === "image" || f.kind === "asset-pdf"
            ? `${f.folder ?? ""}/${f.name}:${f.sizeBytes ?? 0}`
            : `${f.folder ?? ""}/${f.name}:${(f.content ?? "").length}:${(
                f.content ?? ""
              ).slice(0, 64)}:${(f.content ?? "").slice(-64)}`
        )
        .sort(),
    ].join("\0");

    const clientHit = clientCompileCacheRef.current.get(cacheSig);
    if (clientHit) {
      return {
        ok: true as const,
        pdfBlob: clientHit,
        ms: Math.max(1, Math.round(performance.now() - t0)),
        cached: true,
        fast: useFastMode,
      };
    }

    let totalInlineBase64Chars = 0;
    // Stay strictly under Vercel's 4.5 MB serverless request body limit.
    // Already-saved assets in Supabase are hydrated server-side by /api/compile via projectId!
    const MAX_INLINE_BASE64_CHARS = 2_400_000;

    // Pre-scan combined source text so browser never encodes/uploads unreferenced binary images
    const combinedLower = [
      target.content ?? "",
      ...latexFiles
        .filter(
          (f) =>
            f.id !== target.id &&
            (f.kind === "tex" || f.kind === "sty") &&
            f.content
        )
        .map((f) => f.content ?? ""),
    ]
      .join("\n")
      .toLowerCase();

    const supportingFiles = await Promise.all(
      latexFiles
        .filter((f) => f.id !== target.id)
        .map(async (f) => {
          let base64Content: string | undefined;
          const isBinary = f.kind === "image" || f.kind === "asset-pdf";
          const alreadyInCloud =
            isCloudMode && persistedAssetIdsRef.current.has(f.id);

          const lowerName = f.name.toLowerCase();
          const stem = lowerName.replace(/\.[^.]+$/, "");
          const isReferenced =
            !isBinary ||
            combinedLower.includes(lowerName) ||
            (stem.length >= 2 && combinedLower.includes(stem));

          if (
            isBinary &&
            !useFastMode &&
            isReferenced &&
            f.assetUrl &&
            !f.localPath &&
            !alreadyInCloud
          ) {
            if (f.assetUrl.startsWith("data:") && f.assetUrl.includes(",")) {
              const b64 = f.assetUrl.split(",")[1];
              if (
                b64.length > 0 &&
                totalInlineBase64Chars + b64.length <= MAX_INLINE_BASE64_CHARS
              ) {
                totalInlineBase64Chars += b64.length;
                base64Content = b64;
              }
            } else {
              try {
                const assetRes = await fetch(f.assetUrl);
                if (assetRes.ok) {
                  const buf = await assetRes.arrayBuffer();
                  const estB64Len = Math.ceil((buf.byteLength * 4) / 3);
                  if (
                    buf.byteLength > 0 &&
                    totalInlineBase64Chars + estB64Len <= MAX_INLINE_BASE64_CHARS
                  ) {
                    const bytes = new Uint8Array(buf);
                    let binary = "";
                    const chunkSize = 0x8000;
                    for (let i = 0; i < bytes.length; i += chunkSize) {
                      binary += String.fromCharCode(
                        ...Array.from(bytes.subarray(i, i + chunkSize))
                      );
                    }
                    const encoded = btoa(binary);
                    totalInlineBase64Chars += encoded.length;
                    base64Content = encoded;
                  }
                }
              } catch {
                // Ignore unreadable client asset
              }
            }
          }
          return {
            name: f.name,
            folder: f.folder,
            kind: f.kind,
            content: isBinary ? undefined : f.content ?? "",
            storedAssetName: f.storedAssetName,
            localPath: f.localPath,
            base64Content,
          };
        })
    );

    const res = await fetch("/api/compile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: activeProjectId,
        activeFileName: target.name,
        texContent: target.content ?? "",
        projectFiles: supportingFiles,
        fastMode: useFastMode,
      }),
    });

    if (!res.ok) {
      const errPayload = await res.json().catch(() => null);
      return {
        ok: false as const,
        error:
          errPayload?.error ??
          `Kompilasi '${target.name}' gagal (HTTP ${res.status})`,
      };
    }

    const pdfBlob = await res.blob();
    // Save to small client-side LRU cache (max 8 entries)
    if (clientCompileCacheRef.current.size >= 8) {
      const oldest = clientCompileCacheRef.current.keys().next().value;
      if (oldest) clientCompileCacheRef.current.delete(oldest);
    }
    clientCompileCacheRef.current.set(cacheSig, pdfBlob);

    const serverMs = Number(res.headers.get("x-compile-time-ms") || 0);
    const serverCached = res.headers.get("x-compile-cache") === "HIT";
    return {
      ok: true as const,
      pdfBlob,
      ms: serverMs > 0 ? serverMs : Math.round(performance.now() - t0),
      cached: serverCached,
      fast: useFastMode,
    };
  };

  // === Compile Tab Aktif / Dokumen Utama (Fallback Otomatis saat Error) ===
  const handleCompile = async (
    forcedTarget?: ProjectFile,
    fastModeOverride?: boolean
  ) => {
    const targetToCompile = forcedTarget ?? compileTargetFile;
    if (!targetToCompile) {
      setCompileError("Tidak ada file .tex aktif untuk dikompilasi.");
      return;
    }

    setIsCompiling(true);
    setCompileError(null);
    setCompileNotice(null);

    try {
      // 1. Coba kompilasi target awal
      const firstAttempt = await executeCompile(
        targetToCompile,
        fastModeOverride
      );

      if (firstAttempt.ok && firstAttempt.pdfBlob) {
        const nextUrl = URL.createObjectURL(firstAttempt.pdfBlob);
        setCompiledPdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
        setCompiledFromFileName(targetToCompile.name);
        setLastCompileStats({
          ms: firstAttempt.ms,
          cached: firstAttempt.cached,
          fast: firstAttempt.fast,
        });
        recordChangeLog({
          action: "compile",
          fileId: targetToCompile.id,
          fileName: targetToCompile.name,
          summary: `Berhasil mengompilasi ${targetToCompile.name} menjadi PDF`,
          saveSnapshot: false,
        });
        return;
      }

      // 2. Terjadi error pada target awal!
      const firstError = firstAttempt.error ?? "Kompilasi file gagal.";

      // Jika file target bukan Dokumen Utama dan terdapat Dokumen Utama yang tersedia:
      const mainDoc = mainDocumentFile;
      if (mainDoc && mainDoc.id !== targetToCompile.id) {
        // Otomatis beralih mengompilasi Dokumen Utama (main document)
        const mainAttempt = await executeCompile(mainDoc, fastModeOverride);

        if (mainAttempt.ok && mainAttempt.pdfBlob) {
          const nextUrl = URL.createObjectURL(mainAttempt.pdfBlob);
          setCompiledPdfUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return nextUrl;
          });
          setCompiledFromFileName(mainDoc.name);
          setLastCompileStats({
            ms: mainAttempt.ms,
            cached: mainAttempt.cached,
            fast: mainAttempt.fast,
          });
          setCompileNotice(
            `Kompilasi '${targetToCompile.name}' mengalami error. Sistem otomatis beralih mengompilasi Dokumen Utama ('${mainDoc.name}') dan berhasil.`
          );
          setCompileError(null);
          return;
        }

        // Jika Dokumen Utama pun gagal dikompilasi, tampilkan kedua pesan error
        setCompileError(
          `Kompilasi '${targetToCompile.name}' gagal, dan kompilasi Dokumen Utama ('${mainDoc.name}') juga mengalami error:\n\n[Error Dokumen Utama ${mainDoc.name}]:\n${mainAttempt.error}\n\n[Error File ${targetToCompile.name}]:\n${firstError}`
        );
        return;
      }

      // Jika target awal memang sudah Dokumen Utama atau tidak ada Dokumen Utama lain
      setCompileError(firstError);
    } catch (err) {
      setCompileError(
        err instanceof Error ? err.message : "Terjadi kesalahan kompilasi LaTeX."
      );
    } finally {
      setIsCompiling(false);
    }
  };

  // === Verifikasi Sitasi Semantik ===
  const handleVerifyCitation = async (
    citation: DetectedCitation,
    chosenKey?: string
  ) => {
    const keyToVerify = chosenKey ?? citation.activeKey;
    setIsVerifying(true);
    setVerificationError(null);

    setRightPaneMode((prev) =>
      compiledPdfUrl && prev === "compiled"
        ? "split"
        : prev === "compiled"
        ? "source"
        : prev
    );

    const normKey = keyToVerify.toLowerCase().replace(/[^a-z0-9]/g, "");
    const mappedPdf =
      referencePdfs.find(
        (f) =>
          f.citationKey?.toLowerCase() === keyToVerify.toLowerCase() ||
          f.name.replace(/\.pdf$/i, "").toLowerCase() ===
            keyToVerify.toLowerCase()
      ) ??
      referencePdfs.find((f) => {
        const normName = f.name
          .replace(/\.pdf$/i, "")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");
        return (
          normKey.length >= 4 &&
          (normName.includes(normKey) || normKey.includes(normName))
        );
      }) ??
      activeSourcePdf ??
      (referencePdfs.length === 1 ? referencePdfs[0] : undefined);

    if (mappedPdf) {
      setSelectedPdfId(mappedPdf.id);
    }

    // Client-side instant verification cache (0 API calls & 0 Gemini tokens on repeat clicks!)
    const clientVerifyCacheKey = `${mappedPdf?.id ?? "none"}|${keyToVerify.toLowerCase()}|${citation.sentence
      .trim()
      .toLowerCase()}`;
    const cachedVerify = verificationCacheRef.current.get(clientVerifyCacheKey);
    if (cachedVerify) {
      setVerification(cachedVerify);
      setIsVerifying(false);
      return;
    }

    const isCloudMode = process.env.NEXT_PUBLIC_APP_MODE === "cloud";

    try {
      if (!mappedPdf && isCloudMode) {
        throw new Error(
          `Belum ada file PDF referensi untuk sitasi '${keyToVerify}'. Silakan unggah PDF terlebih dahulu di tab Referensi PDF (kiri) lalu klik AI Cek kembali.`
        );
      }

      // Ekstrak kalimat & koordinat bounding box langsung di browser (mendukung Gemini Embedding di Cloud tanpa server Python)
      let extractedSentences = undefined;
      if (mappedPdf?.pdfUrl) {
        try {
          const spans = await extractPdfSentencesFromUrl(mappedPdf.pdfUrl);
          if (spans.length > 0) {
            extractedSentences = spans;
          } else if (isCloudMode) {
            throw new Error(
              `PDF '${mappedPdf.name}' tidak memiliki teks yang bisa dipilih (kemungkinan hasil scan gambar).`
            );
          }
        } catch (extractErr) {
          if (isCloudMode) {
            throw new Error(
              extractErr instanceof Error
                ? extractErr.message
                : `Gagal membaca isi PDF '${mappedPdf.name}'. Silakan unggah ulang PDF di tab Referensi PDF.`
            );
          }
        }
      }

      const response = await fetch(`/api/citations/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          citation_key: keyToVerify,
          draft_sentence: citation.sentence,
          pdf_filename: mappedPdf?.name ?? null,
          pdf_path: mappedPdf?.localPath ?? null,
          top_k: 3,
          sentences: extractedSentences,
        }),
      });

      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(
          detail?.detail ??
            detail?.error ??
            `Verifikasi gagal (${response.status}). Pastikan PDF untuk sitasi '${keyToVerify}' sudah diunggah.`
        );
      }

      const result: CitationVerifyResponse = await response.json();
      if (verificationCacheRef.current.size >= 100) {
        const oldest = verificationCacheRef.current.keys().next().value;
        if (oldest) verificationCacheRef.current.delete(oldest);
      }
      verificationCacheRef.current.set(clientVerifyCacheKey, result);
      setVerification(result);

      const foundInList = referencePdfs.find(
        (p) => p.name.toLowerCase() === result.pdf_filename.toLowerCase()
      );
      if (foundInList) {
        setSelectedPdfId(foundInList.id);
      }
    } catch (err) {
      setVerificationError(
        err instanceof Error
          ? err.message
          : "Tidak dapat terhubung ke server Python NLP di localhost:8000."
      );
    } finally {
      setIsVerifying(false);
    }
  };

  const handleJumpToCitation = (occ: CitationOccurrence) => {
    const target = latexFiles.find((f) => f.id === occ.fileId);
    if (target) {
      activateLatexTab(target);
    }
    setTargetNavigation({
      fileId: occ.fileId,
      lineNumber: occ.lineNumber,
      timestamp: Date.now(),
    });
  };

  const handleVerifyCitationOccurrence = (occ: CitationOccurrence) => {
    handleJumpToCitation(occ);
    handleVerifyCitation(
      {
        sentence: occ.sentence,
        citationKeys: [occ.citationKey],
        activeKey: occ.citationKey,
        startOffset: 0,
        endOffset: occ.sentence.length,
        lineNumber: occ.lineNumber,
      },
      occ.citationKey
    );
  };

  const renderPaneById = (paneId: PaneId, orderIdx: number) => {
    const canMoveLeft = orderIdx > 0;
    const canMoveRight = orderIdx < paneOrder.length - 1;

    if (paneId === "sidebar") {
      return (
        <FileExplorer
          activeSection={sidebarSection}
          onChangeSection={setSidebarSection}
          latexFiles={latexFiles}
          latexFolders={latexFolders}
          referencePdfs={referencePdfs}
          pdfFolders={pdfFolders}
          pdfFolderPath={pdfFolderPath}
          onRescanPdfFolder={handleRescanPdfFolder}
          activeFileId={activeEditorFile?.id ?? ""}
          activeEditorFile={activeEditorFile}
          activeCursorLine={activeCursorLine}
          onJumpToOutlineLine={(fileId, lineNumber) => {
            const targetFile = latexFiles.find((f) => f.id === fileId);
            if (targetFile) activateLatexTab(targetFile);
            setTargetNavigation({
              fileId,
              lineNumber,
              timestamp: Date.now(),
            });
          }}
          onCloseSidebar={() => setSidebarVisible(false)}
          activeCompileTexId={compileTargetFile?.id ?? null}
          mainDocumentFileId={mainDocumentFile?.id ?? null}
          onSetMainDocument={handleSetMainDocument}
          selectedPdfId={activeSourcePdf?.id ?? null}
          bibEntries={bibEntries}
          citationOccurrences={citationOccurrences}
          isAutoMatching={isAutoMatching}
          autoMatchSummary={autoMatchSummary}
          canMoveLeft={canMoveLeft}
          canMoveRight={canMoveRight}
          onMovePaneLeft={() => movePane("sidebar", -1)}
          onMovePaneRight={() => movePane("sidebar", 1)}
          onSelectLatexFile={activateLatexTab}
          onUploadLatexFiles={handleUploadLatexFiles}
          onCreateLatexFile={handleCreateLatexFile}
          onRenameLatexFile={handleRenameLatexFile}
          onDeleteLatexFile={handleDeleteLatexFile}
          onMoveLatexFile={handleMoveLatexFile}
          onCreateLatexFolder={handleCreateLatexFolder}
          onRenameLatexFolder={handleRenameLatexFolder}
          onDeleteLatexFolder={handleDeleteLatexFolder}
          onSelectPdf={handleSelectPdf}
          onUploadPdfFiles={handleUploadPdfFiles}
          onConnectScannedPdfs={handleConnectScannedPdfs}
          onImportBrowserFolder={handleImportBrowserFolder}
          onUpdatePdfCitationKey={handleUpdatePdfCitationKey}
          onRenamePdfFile={handleRenamePdfFile}
          onDeletePdfFile={handleDeletePdfFile}
          onMovePdfFile={handleMovePdfFile}
          onCreatePdfFolder={handleCreatePdfFolder}
          onRenamePdfFolder={handleRenamePdfFolder}
          onDeletePdfFolder={handleDeletePdfFolder}
          onRunAutoMatchBib={() => runAutoMatchBib(true)}
          onJumpToCitation={handleJumpToCitation}
          onVerifyCitationOccurrence={handleVerifyCitationOccurrence}
        />
      );
    }

    if (paneId === "editor") {
      return (
        <LatexEditor
          file={activeEditorFile}
          openTabs={openTabs}
          bibEntries={bibEntries}
          projectImages={latexFiles.filter(
            (f) => f.kind === "image" || f.kind === "asset-pdf"
          )}
          theme={theme}
          editorPaperMode={editorPaperMode}
          targetNavigation={targetNavigation}
          onClearTargetNavigation={() => setTargetNavigation(null)}
          editorCommand={editorCommand}
          onCursorLineChange={setActiveCursorLine}
          mainDocumentFileId={mainDocumentFile?.id ?? null}
          isVerifying={isVerifying}
          canMoveLeft={canMoveLeft}
          canMoveRight={canMoveRight}
          onMovePaneLeft={() => movePane("editor", -1)}
          onMovePaneRight={() => movePane("editor", 1)}
          onSelectTab={handleSelectTab}
          onCloseTab={handleCloseTab}
          onCreateNewTex={handleQuickCreateUntitledTex}
          onChangeContent={handleChangeContent}
          onVerifyCitation={handleVerifyCitation}
        />
      );
    }

    return (
      <PdfPane
        mode={rightPaneMode}
        onChangeMode={setRightPaneMode}
        splitRatio={splitRatio}
        onChangeSplitRatio={setSplitRatio}
        isParentResizing={isResizingPanes}
        canMoveLeft={canMoveLeft}
        canMoveRight={canMoveRight}
        onMovePaneLeft={() => movePane("viewer", -1)}
        onMovePaneRight={() => movePane("viewer", 1)}
        compileTargetFile={compileTargetFile}
        mainDocumentFile={mainDocumentFile}
        isCompiling={isCompiling}
        onCompile={handleCompile}
        onCompileMainDocument={() =>
          mainDocumentFile && handleCompile(mainDocumentFile)
        }
        compiledPdfUrl={compiledPdfUrl}
        compiledFromFileName={compiledFromFileName}
        compileError={compileError}
        compileNotice={compileNotice}
        onClearCompileNotice={() => setCompileNotice(null)}
        referencePdfs={referencePdfs}
        selectedPdfId={activeSourcePdf?.id ?? null}
        onSelectPdfId={(id) => setSelectedPdfId(id)}
        onUploadPdfFiles={handleUploadPdfFiles}
        onOpenPdfManager={() => setSidebarSection("pdf")}
        sourcePdfUrl={activeSourcePdf?.pdfUrl ?? null}
        sourcePdfName={activeSourcePdf?.name}
        sourcePdfCitationKey={
          activeSourcePdf?.citationKey ||
          activeSourcePdf?.name.replace(/\.pdf$/i, "") ||
          null
        }
        verification={verification}
        verificationError={verificationError}
        isPresentationFile={isCurrentPresentation}
        onOpenPresentationMode={() => setIsPresentationModeOpen(true)}
        fastCompileMode={fastCompileMode}
        onToggleFastCompileMode={() => setFastCompileMode((v) => !v)}
        lastCompileStats={lastCompileStats}
        onInsertParaphrase={(latexText, citedKey) => {
          // Ensure a .tex file is active before inserting into Monaco
          let targetTex =
            activeEditorFile && activeEditorFile.kind === "tex"
              ? activeEditorFile
              : latexFiles.find((f) => f.id === lastActiveTexId) ??
                mainDocumentFile ??
                latexFiles.find((f) => f.kind === "tex") ??
                null;
          if (targetTex && targetTex.id !== activeEditorFile?.id) {
            activateLatexTab(targetTex);
            setTimeout(() => {
              dispatchEditorCommand("insert_text", latexText);
            }, 80);
          } else {
            dispatchEditorCommand("insert_text", latexText);
          }
          recordChangeLog({
            action: "edit_file",
            fileId: targetTex?.id,
            fileName: targetTex?.name,
            summary: `Menyisipkan parafrase AI + \\cite{${citedKey}} dari PDF sumber`,
            saveSnapshot: false,
          });
        }}
      />
    );
  };

  const fetchAnnotations = useCallback(async () => {
    if (!activeProjectId) return;
    setIsLoadingAnnotations(true);
    try {
      const res = await fetch(
        `/api/projects/annotations?projectId=${encodeURIComponent(
          activeProjectId
        )}`,
        { cache: "no-store", headers: getWorkspaceHeaders(false) }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          annotations?: SupervisorAnnotation[];
        };
        setAnnotations(data.annotations ?? []);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setIsLoadingAnnotations(false);
    }
  }, [activeProjectId, getWorkspaceHeaders]);

  useEffect(() => {
    if (!isHydrated || !activeProjectId) return;
    fetchAnnotations();
  }, [isHydrated, activeProjectId, fetchAnnotations]);

  // Automatically compile the main document when a Supervisor opens the project (PDF-only view)
  useEffect(() => {
    if (
      !isHydrated ||
      currentUserRole !== "supervisor" ||
      compiledPdfUrl ||
      isCompiling
    ) {
      return;
    }
    if (autoCompiledSupervisorProjRef.current === activeProjectId) return;
    const target = mainDocumentFile ?? compileTargetFile;
    if (target) {
      autoCompiledSupervisorProjRef.current = activeProjectId;
      handleCompile(target);
    }
  }, [
    isHydrated,
    currentUserRole,
    activeProjectId,
    compiledPdfUrl,
    isCompiling,
    mainDocumentFile,
    compileTargetFile,
  ]);

  const isCurrentPresentation = useMemo(
    () =>
      isBeamerLatex(compileTargetFile?.content) ||
      isBeamerLatex(mainDocumentFile?.content),
    [compileTargetFile?.content, mainDocumentFile?.content]
  );

  const unresolvedAnnotationsCount = useMemo(
    () => annotations.filter((a) => !a.resolved).length,
    [annotations]
  );

  const handleJumpToTextInEditor = useCallback(
    (quotedText: string) => {
      const words = quotedText
        .replace(/[^a-zA-Z0-9\u00C0-\u024F\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3);
      if (words.length === 0) {
        setIsFeedbackReviewOpen(false);
        return;
      }

      const probePhrases = [
        words.slice(0, 5).join(" ").toLowerCase(),
        words.slice(0, 3).join(" ").toLowerCase(),
        words[0].toLowerCase(),
      ].filter(Boolean);

      const texFiles = latexFiles.filter(
        (f) => f.kind === "tex" && typeof f.content === "string"
      );

      for (const phrase of probePhrases) {
        for (const f of texFiles) {
          const lines = (f.content ?? "").split("\n");
          for (let i = 0; i < lines.length; i++) {
            const plainLine = lines[i]
              .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?\{([^}]*)\}/g, "$1")
              .replace(/[^a-zA-Z0-9\u00C0-\u024F\s]/g, " ")
              .replace(/\s+/g, " ")
              .toLowerCase();
            if (plainLine.includes(phrase)) {
              activateLatexTab(f);
              setTargetNavigation({
                fileId: f.id,
                lineNumber: i + 1,
                timestamp: Date.now(),
              });
              setIsFeedbackReviewOpen(false);
              return;
            }
          }
        }
      }
      setIsFeedbackReviewOpen(false);
    },
    [latexFiles, activateLatexTab]
  );

  const visiblePaneOrder = useMemo(
    () =>
      sidebarVisible ? paneOrder : paneOrder.filter((id) => id !== "sidebar"),
    [paneOrder, sidebarVisible]
  );

  const visiblePaneTotalWidth = useMemo(
    () =>
      visiblePaneOrder.reduce((acc, id) => acc + (paneWidths[id] ?? 33), 0) ||
      100,
    [visiblePaneOrder, paneWidths]
  );

  if (!isHydrated) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-app text-main gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/15 text-accent">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
        <p className="text-xs font-medium text-secondary">
          Memuat ruang kerja proyek...
        </p>
      </div>
    );
  }

  if (workspaceLoadError) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-app text-main p-6">
        <div className="max-w-md w-full rounded-2xl border border-subtle bg-panel p-6 text-center shadow-xl space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/15 text-rose-500">
            <RefreshCw className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-main">
              Gagal Memuat Proyek
            </h2>
            <p className="mt-1.5 text-xs text-secondary leading-relaxed">
              {workspaceLoadError}
            </p>
            <p className="mt-1 text-[11px] text-muted">
              Data proyek Anda aman di server dan tidak ditimpa.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            {onBackToDashboard && (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="rounded-lg border border-subtle bg-surface px-3.5 py-2 text-xs font-semibold text-main hover:bg-hover transition"
              >
                Kembali ke All projects
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                setIsHydrated(false);
                await loadWorkspaceInitial();
                setIsHydrated(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1f8a4c] hover:bg-[#19733f] px-4 py-2 text-xs font-semibold text-white transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Coba Muat Ulang</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // SUPERVISOR MODE: Strictly render ONLY the compiled PDF & feedback review UI (zero LaTeX source code)
  if (currentUserRole === "supervisor") {
    return (
      <SupervisorPdfReview
        mode="supervisor-full"
        projectId={activeProjectId}
        projectName={activeProjectName}
        pdfUrl={compiledPdfUrl}
        isCompiling={isCompiling}
        compileError={compileError}
        onRecompile={() => {
          const target = mainDocumentFile ?? compileTargetFile;
          if (target) handleCompile(target, false);
        }}
        currentUserId={getOrCreateClientUserId()}
        currentUserName={currentUserName}
        currentUserRole="supervisor"
        annotations={annotations}
        isLoadingAnnotations={isLoadingAnnotations}
        onAnnotationsChange={setAnnotations}
        onRefreshAnnotations={fetchAnnotations}
        onBackToDashboard={onBackToDashboard}
        onLogout={onLogout}
      />
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-app text-main">
      {/* Overleaf-Style Global Top Bar */}
      <header
        ref={topMenuBarRef}
        className="relative z-30 flex h-11 shrink-0 items-center justify-between border-b border-subtle bg-app px-2.5 gap-2 select-none"
      >
        {/* LEFT: Logo (returns to All projects) + File / Edit / Insert / View / Format / Help */}
        <div className="flex items-center gap-1 min-w-0">
          {onBackToDashboard ? (
            <button
              type="button"
              onClick={onBackToDashboard}
              title="CiteTrace LaTeX — Kembali ke All projects"
              className="group mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-white shadow-xs hover:brightness-110 transition"
            >
              <Sparkles className="w-4 h-4" />
            </button>
          ) : (
            <div className="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-white shadow-xs">
              <Sparkles className="w-4 h-4" />
            </div>
          )}

          {/* Menu Bar */}
          <nav className="hidden md:flex items-center gap-0.5 text-[12.5px] font-medium text-secondary">
            {/* FILE */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenTopMenu((p) => (p === "file" ? null : "file"))
                }
                className={`rounded px-2 py-1 transition ${
                  openTopMenu === "file"
                    ? "bg-hover text-main"
                    : "hover:bg-hover hover:text-main"
                }`}
              >
                File
              </button>
              {openTopMenu === "file" && (
                <div className="absolute left-0 top-full mt-1 w-52 rounded-lg border border-subtle bg-panel p-1 shadow-xl z-50 text-xs text-main">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenTopMenu(null);
                      handleQuickCreateUntitledTex();
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    New .tex File
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenTopMenu(null);
                      setIsProjectModalOpen(true);
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Open / Switch Project...
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenTopMenu(null);
                      handleExportProjectJson();
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Download Backup (.zip)
                  </button>
                  {onBackToDashboard && (
                    <>
                      <div className="my-1 border-t border-subtle" />
                      <button
                        type="button"
                        onClick={() => {
                          setOpenTopMenu(null);
                          onBackToDashboard();
                        }}
                        className="w-full rounded px-2.5 py-1.5 text-left text-[#27b863] font-semibold hover:bg-hover"
                      >
                        Back to All projects
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* EDIT */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenTopMenu((p) => (p === "edit" ? null : "edit"))
                }
                className={`rounded px-2 py-1 transition ${
                  openTopMenu === "edit"
                    ? "bg-hover text-main"
                    : "hover:bg-hover hover:text-main"
                }`}
              >
                Edit
              </button>
              {openTopMenu === "edit" && (
                <div className="absolute left-0 top-full mt-1 w-48 rounded-lg border border-subtle bg-panel p-1 shadow-xl z-50 text-xs text-main">
                  <button
                    type="button"
                    onClick={() => dispatchEditorCommand("undo")}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatchEditorCommand("redo")}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Redo
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatchEditorCommand("find")}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Find &amp; Replace (Ctrl+F)
                  </button>
                  <div className="my-1 border-t border-subtle" />
                  <button
                    type="button"
                    onClick={() => {
                      setOpenTopMenu(null);
                      runAutoMatchBib(true);
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Auto-match PDF ke .bib
                  </button>
                </div>
              )}
            </div>

            {/* INSERT */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenTopMenu((p) => (p === "insert" ? null : "insert"))
                }
                className={`rounded px-2 py-1 transition ${
                  openTopMenu === "insert"
                    ? "bg-hover text-main"
                    : "hover:bg-hover hover:text-main"
                }`}
              >
                Insert
              </button>
              {openTopMenu === "insert" && (
                <div className="absolute left-0 top-full mt-1 w-48 rounded-lg border border-subtle bg-panel p-1 shadow-xl z-50 text-xs text-main">
                  {(
                    [
                      ["cite", "Citation (\\cite{})"],
                      ["section", "Section"],
                      ["subsection", "Subsection"],
                      ["figure", "Figure Environment"],
                      ["table", "Table Environment"],
                      ["equation", "Equation Block"],
                    ] as const
                  ).map(([cmd, label]) => (
                    <button
                      key={cmd}
                      type="button"
                      onClick={() => dispatchEditorCommand(cmd)}
                      className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* VIEW */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenTopMenu((p) => (p === "view" ? null : "view"))
                }
                className={`rounded px-2 py-1 transition ${
                  openTopMenu === "view"
                    ? "bg-hover text-main"
                    : "hover:bg-hover hover:text-main"
                }`}
              >
                View
              </button>
              {openTopMenu === "view" && (
                <div className="absolute left-0 top-full mt-1 w-52 rounded-lg border border-subtle bg-panel p-1 shadow-xl z-50 text-xs text-main">
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarVisible((v) => !v);
                      setOpenTopMenu(null);
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    {sidebarVisible ? "Sembunyikan File tree" : "Tampilkan File tree"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRightPaneMode("compiled");
                      setOpenTopMenu(null);
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Compiled PDF Only
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRightPaneMode("source");
                      setOpenTopMenu(null);
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Source PDF (AI Cek)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRightPaneMode("split");
                      setOpenTopMenu(null);
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Split PDF View
                  </button>
                  <div className="my-1 border-t border-subtle" />
                  <button
                    type="button"
                    onClick={() => {
                      setEditorPaperMode((m) =>
                        m === "light" ? "dark" : "light"
                      );
                      setOpenTopMenu(null);
                    }}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Kertas Kode: {editorPaperMode === "light" ? "Gelap" : "Terang"}
                  </button>
                </div>
              )}
            </div>

            {/* FORMAT */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenTopMenu((p) => (p === "format" ? null : "format"))
                }
                className={`rounded px-2 py-1 transition ${
                  openTopMenu === "format"
                    ? "bg-hover text-main"
                    : "hover:bg-hover hover:text-main"
                }`}
              >
                Format
              </button>
              {openTopMenu === "format" && (
                <div className="absolute left-0 top-full mt-1 w-48 rounded-lg border border-subtle bg-panel p-1 shadow-xl z-50 text-xs text-main">
                  <button
                    type="button"
                    onClick={() => dispatchEditorCommand("bold")}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Bold (\\textbf)
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatchEditorCommand("italic")}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Italic (\\textit)
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatchEditorCommand("math")}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Inline Math ($...$)
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatchEditorCommand("itemize")}
                    className="w-full rounded px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    Bulleted List
                  </button>
                </div>
              )}
            </div>

            {/* HELP */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenTopMenu((p) => (p === "help" ? null : "help"))
                }
                className={`rounded px-2 py-1 transition ${
                  openTopMenu === "help"
                    ? "bg-hover text-main"
                    : "hover:bg-hover hover:text-main"
                }`}
              >
                Help
              </button>
              {openTopMenu === "help" && (
                <div className="absolute left-0 top-full mt-1 w-72 rounded-lg border border-subtle bg-panel p-3 shadow-xl z-50 text-xs text-secondary space-y-2">
                  <div className="font-bold text-main">
                    Pintasan CiteTrace LaTeX
                  </div>
                  <ul className="space-y-1 text-[11px]">
                    <li>
                      • Klik logo hijau di kiri atas untuk kembali ke{" "}
                      <strong className="text-main">All projects</strong>.
                    </li>
                    <li>
                      • Letakkan kursor di dekat{" "}
                      <code className="text-cite">\cite&#123;...&#125;</code>{" "}
                      atau tekan <code className="text-main">Ctrl+Shift+V</code>{" "}
                      untuk <strong className="text-main">AI Cek</strong>.
                    </li>
                    <li>
                      • Gunakan ikon PDF di bilah kiri untuk mengunggah PDF
                      referensi &amp; melacak sitasi.
                    </li>
                  </ul>
                </div>
              )}
            </div>
          </nav>
        </div>

        {/* CENTER: Project Title Dropdown + Subtle Sync Indicator */}
        <div className="flex items-center justify-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setIsProjectModalOpen(true)}
            title="Klik untuk mengganti, membuat, atau mengelola proyek"
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-semibold text-main hover:bg-hover transition min-w-0"
          >
            <span className="max-w-[240px] sm:max-w-[320px] truncate">
              {activeProjectName}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-secondary shrink-0" />
          </button>

          {isSavingState ? (
            <Loader2
              className="w-3.5 h-3.5 animate-spin text-accent shrink-0"
              aria-label="Menyimpan otomatis"
            />
          ) : (
            <span
              title="Tersimpan otomatis"
              className="hidden sm:inline-flex items-center text-accent/80 shrink-0"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
            </span>
          )}

          {projectFolderPath && (
            <div
              title={`Tersinkron dengan folder disk:\n${projectFolderPath}${
                lastDiskSyncTime
                  ? `\nSinkron terakhir: ${lastDiskSyncTime.toLocaleTimeString()}`
                  : ""
              }`}
              className="hidden xl:inline-flex items-center gap-1 rounded bg-emerald-500/10 border border-emerald-500/30 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-400"
            >
              <HardDrive className="w-3 h-3 text-emerald-400 shrink-0" />
              {isDiskSyncing ? (
                <RefreshCw className="w-2.5 h-2.5 animate-spin" />
              ) : (
                <span className="max-w-[110px] truncate font-mono">
                  {projectFolderPath.split("/").pop()}
                </span>
              )}
            </div>
          )}
        </div>

        {/* RIGHT: Presentation (Beamer) | Feedback Supervisor | History | Layout | Share */}
        <div className="flex items-center gap-1.5 text-xs shrink-0">
          {isCurrentPresentation && (
            <button
              type="button"
              onClick={() => setIsPresentationModeOpen(true)}
              title="Buka Mode Presentasi Full View & Interaktif (Beamer)"
              className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1.5 text-[12px] font-semibold text-white shadow-xs transition"
            >
              <Presentation className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Presentasi</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setIsFeedbackReviewOpen(true);
              fetchAnnotations();
              if (!compiledPdfUrl && !isCompiling) {
                const target = compileTargetFile ?? mainDocumentFile;
                if (target) handleCompile(target);
              }
            }}
            title="Lihat coretan, highlight & catatan feedback dari Supervisor"
            className={`relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12.5px] font-medium transition ${
              unresolvedAnnotationsCount > 0
                ? "bg-amber-500/15 text-amber-500 hover:bg-amber-500/25"
                : "text-secondary hover:bg-hover hover:text-main"
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span className="hidden lg:inline">Feedback</span>
            {unresolvedAnnotationsCount > 0 && (
              <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-slate-950">
                {unresolvedAnnotationsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsChangeLogModalOpen(true)}
            title="Lihat riwayat perubahan dan pulihkan versi sebelumnya"
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12.5px] font-medium text-secondary hover:bg-hover hover:text-main transition"
          >
            <History className="w-4 h-4" />
            <span className="hidden sm:inline">History</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() =>
                setOpenTopMenu((p) => (p === "layout" ? null : "layout"))
              }
              title="Atur tata letak panel & tema"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12.5px] font-medium transition ${
                openTopMenu === "layout"
                  ? "bg-hover text-main"
                  : "text-secondary hover:bg-hover hover:text-main"
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
              <span className="hidden sm:inline">Layout</span>
            </button>

            {openTopMenu === "layout" && (
              <div className="absolute right-0 top-full mt-1 w-56 rounded-lg border border-subtle bg-panel p-1.5 shadow-xl z-50 text-xs text-main space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSidebarVisible((v) => !v);
                    setOpenTopMenu(null);
                  }}
                  className="w-full flex items-center justify-between rounded px-2.5 py-1.5 hover:bg-hover"
                >
                  <span>Panel File tree</span>
                  <span className="text-[10px] text-[#27b863] font-semibold">
                    {sidebarVisible ? "Tampil" : "Sembunyi"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditorPaperMode((m) =>
                      m === "light" ? "dark" : "light"
                    );
                    setOpenTopMenu(null);
                  }}
                  className="w-full flex items-center justify-between rounded px-2.5 py-1.5 hover:bg-hover"
                >
                  <span>Kertas Editor Kode</span>
                  <span className="text-[10px] text-secondary font-semibold">
                    {editorPaperMode === "light" ? "Terang" : "Gelap"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: ThemeMode =
                      theme === "warm-light" ? "soft-dark" : "warm-light";
                    setTheme(next);
                    onThemeChange?.(next);
                    setOpenTopMenu(null);
                  }}
                  className="w-full flex items-center justify-between rounded px-2.5 py-1.5 hover:bg-hover"
                >
                  <span>Tema Aplikasi</span>
                  <span className="text-[10px] text-secondary font-semibold">
                    {theme === "soft-dark" ? "Dark" : "Light"}
                  </span>
                </button>
                <div className="my-1 border-t border-subtle" />
                <button
                  type="button"
                  onClick={() => {
                    setSidebarVisible(true);
                    resetLayout();
                    setOpenTopMenu(null);
                  }}
                  className="w-full flex items-center gap-2 rounded px-2.5 py-1.5 text-secondary hover:bg-hover hover:text-main"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Panel Default</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsCollabModalOpen(true)}
            title="Bagikan proyek & undang kolaborator dengan kode token"
            className="ml-0.5 inline-flex items-center gap-1.5 rounded-md bg-[#1f8a4c] hover:bg-[#19733f] px-3 py-1.5 text-[12.5px] font-semibold text-white shadow-xs transition"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Share</span>
          </button>
        </div>
      </header>

      {/* Main Body: Left Vertical Icon Rail + Resizable 3-Pane Split Workspace */}
      <div className="flex flex-1 min-h-0 w-full overflow-hidden">
        {/* Overleaf-style Left Vertical Activity Rail */}
        <aside className="flex w-11 shrink-0 flex-col items-center justify-between border-r border-subtle bg-app py-2 select-none">
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (sidebarVisible && sidebarSection === "latex") {
                  setSidebarVisible(false);
                } else {
                  setSidebarSection("latex");
                  setSidebarVisible(true);
                }
              }}
              title="File tree & File outline"
              className={`flex h-8 w-8 items-center justify-center rounded-md transition ${
                sidebarVisible && sidebarSection === "latex"
                  ? "bg-[#1e7a44] text-white shadow-2xs"
                  : "text-secondary hover:bg-hover hover:text-main"
              }`}
            >
              <FolderTree className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => dispatchEditorCommand("find")}
              title="Cari di dalam file aktif (Ctrl+F)"
              className="flex h-8 w-8 items-center justify-center rounded-md text-secondary hover:bg-hover hover:text-main transition"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (sidebarVisible && sidebarSection === "pdf") {
                  setSidebarVisible(false);
                } else {
                  setSidebarSection("pdf");
                  setSidebarVisible(true);
                }
              }}
              title={`Referensi PDF & Citation Tracker (${referencePdfs.length})`}
              className={`relative flex h-8 w-8 items-center justify-center rounded-md transition ${
                sidebarVisible && sidebarSection === "pdf"
                  ? "bg-[#1e7a44] text-white shadow-2xs"
                  : "text-secondary hover:bg-hover hover:text-main"
              }`}
            >
              <FileText className="w-4 h-4" />
              {referencePdfs.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-cite px-0.5 text-[9px] font-bold text-white">
                  {referencePdfs.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                setRightPaneMode((prev) =>
                  prev === "compiled" ? "split" : "compiled"
                )
              }
              title="Toggle AI Source PDF Split View"
              className={`flex h-8 w-8 items-center justify-center rounded-md transition ${
                rightPaneMode !== "compiled"
                  ? "bg-[#239b56]/20 text-[#27b863]"
                  : "text-secondary hover:bg-hover hover:text-main"
              }`}
            >
              <Sparkles className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setIsProjectModalOpen(true)}
              title="Buka / Kelola Proyek"
              className="flex h-8 w-8 items-center justify-center rounded-md text-secondary hover:bg-hover hover:text-main transition"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next: ThemeMode =
                  theme === "warm-light" ? "soft-dark" : "warm-light";
                setTheme(next);
                onThemeChange?.(next);
              }}
              title={
                theme === "soft-dark"
                  ? "Ganti ke Mode Terang"
                  : "Ganti ke Mode Gelap"
              }
              className="flex h-8 w-8 items-center justify-center rounded-md text-secondary hover:bg-hover hover:text-main transition"
            >
              {theme === "soft-dark" ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                setOpenTopMenu((p) => (p === "help" ? null : "help"))
              }
              title="Bantuan & Pintasan"
              className="flex h-8 w-8 items-center justify-center rounded-md text-secondary hover:bg-hover hover:text-main transition"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                title={authUser ? `Keluar (${authUser.email})` : "Keluar"}
                className="flex h-8 w-8 items-center justify-center rounded-md text-secondary hover:bg-rose-500/15 hover:text-rose-400 transition"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </aside>

        {/* Main Resizable Split Workspace */}
        <main
          ref={workspaceRowRef}
          className={`flex flex-1 min-h-0 min-w-0 overflow-hidden ${
            isResizingPanes ? "select-none cursor-col-resize" : ""
          }`}
        >
          {visiblePaneOrder.map((paneId, idx) => {
            const normalizedPct =
              ((paneWidths[paneId] ?? 33) / visiblePaneTotalWidth) * 100;
            const originalOrderIdx = paneOrder.indexOf(paneId);
            return (
              <React.Fragment key={paneId}>
                <div
                  style={{ width: `${normalizedPct}%` }}
                  className="h-full min-h-0 min-w-0 overflow-hidden flex flex-col"
                >
                  {renderPaneById(paneId, originalOrderIdx)}
                </div>

                {idx < visiblePaneOrder.length - 1 && (
                  <div
                    onMouseDown={(e) => startPaneResize(originalOrderIdx, e)}
                    title="Tarik kiri/kanan untuk mengatur lebar panel"
                    className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-app border-x border-subtle hover:bg-accent/25 active:bg-accent/40 transition-colors"
                  >
                    <div className="h-10 w-0.5 rounded-full bg-strong group-hover:bg-accent" />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </main>
      </div>

      <ProjectModal
        isOpen={isProjectModalOpen}
        onClose={() => setIsProjectModalOpen(false)}
        projects={projectsList}
        activeProjectId={activeProjectId}
        onOpenProject={handleOpenProject}
        onOpenDiskProject={handleOpenDiskProject}
        onCreateNewProject={handleCreateNewProject}
        onRenameProject={handleRenameProject}
        onDeleteProject={handleDeleteProject}
        onImportLocalFolder={handleImportLocalFolder}
        onExportProjectJson={handleExportProjectJson}
        onImportProjectJson={handleImportProjectJson}
      />

      <CollaborationModal
        isOpen={isCollabModalOpen}
        onClose={() => setIsCollabModalOpen(false)}
        projectId={activeProjectId}
        projectName={activeProjectName}
        clientUserId={getOrCreateClientUserId()}
        currentUserName={currentUserName}
        onChangeUserName={handleChangeUserName}
        onJoinedProject={async (joinedProjectId) => {
          if (joinedProjectId) {
            try {
              window.localStorage.setItem(
                "citetrace_active_project_id",
                joinedProjectId
              );
            } catch {
              // Ignore
            }
            await handleOpenProject(joinedProjectId);
            setIsCollabModalOpen(false);
          }
        }}
      />

      <ChangeLogModal
        isOpen={isChangeLogModalOpen}
        onClose={() => setIsChangeLogModalOpen(false)}
        projectId={activeProjectId}
        projectName={activeProjectName}
        onRestoreSnapshot={(fileId, fileName, restoredContent) => {
          const existing = latexFiles.find(
            (f) =>
              f.id === fileId ||
              f.name.toLowerCase() === fileName.toLowerCase()
          );
          if (existing) {
            const prevContent = existing.content ?? "";
            dirtyLatexFileIdsRef.current.add(existing.id);
            setLatexFiles((prev) =>
              prev.map((f) =>
                f.id === existing.id ? { ...f, content: restoredContent } : f
              )
            );
            lastLoggedContentRef.current.set(existing.id, restoredContent);
            activateLatexTab({ ...existing, content: restoredContent });
            recordChangeLog({
              action: "restore_version",
              fileId: existing.id,
              fileName: existing.name,
              summary: `Memulihkan ${existing.name} ke versi sebelumnya`,
              prevContent,
              nextContent: restoredContent,
              saveSnapshot: true,
            });
          }
        }}
      />
      <PresentationMode
        isOpen={isPresentationModeOpen}
        onClose={() => setIsPresentationModeOpen(false)}
        pdfUrl={compiledPdfUrl}
        projectName={activeProjectName}
        fileName={
          compiledFromFileName ??
          compileTargetFile?.name ??
          mainDocumentFile?.name ??
          "presentasi.tex"
        }
        texContent={compileTargetFile?.content ?? mainDocumentFile?.content}
        isCompiling={isCompiling}
        compileError={compileError}
        onRecompile={() => {
          const target = compileTargetFile ?? mainDocumentFile;
          if (target) handleCompile(target, false);
        }}
      />

      {isFeedbackReviewOpen && (
        <SupervisorPdfReview
          mode="owner-panel"
          projectId={activeProjectId}
          projectName={activeProjectName}
          pdfUrl={compiledPdfUrl}
          isCompiling={isCompiling}
          compileError={compileError}
          onRecompile={() => {
            const target = compileTargetFile ?? mainDocumentFile;
            if (target) handleCompile(target);
          }}
          currentUserId={getOrCreateClientUserId()}
          currentUserName={currentUserName}
          currentUserRole={currentUserRole}
          annotations={annotations}
          isLoadingAnnotations={isLoadingAnnotations}
          onAnnotationsChange={setAnnotations}
          onRefreshAnnotations={fetchAnnotations}
          onClosePanel={() => setIsFeedbackReviewOpen(false)}
          onJumpToTextInEditor={handleJumpToTextInEditor}
        />
      )}
    </div>
  );
}

import {
  FileKind,
  PersistedWorkspaceState,
  ProjectFile,
  ProjectSummary,
  ThemeMode,
} from "@/types/project";

const IMAGE_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".eps",
];

const TEXT_CODE_EXTENSIONS = [
  ".tex",
  ".bib",
  ".sty",
  ".cls",
  ".bst",
  ".def",
  ".clo",
  ".txt",
  ".md",
  ".py",
  ".r",
  ".m",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".java",
  ".js",
  ".ts",
  ".jsx",
  ".tsx",
  ".sh",
  ".sql",
  ".csv",
  ".tsv",
  ".dat",
  ".json",
  ".yaml",
  ".yml",
  ".xml",
  ".ipynb",
  ".cfg",
  ".ini",
];

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "__pycache__",
  ".venv",
  "venv",
  ".vscode",
  ".idea",
]);

const IGNORED_EXTENSIONS = [
  ".aux",
  ".log",
  ".synctex.gz",
  ".toc",
  ".out",
  ".bbl",
  ".blg",
  ".fls",
  ".fdb_latexmk",
  ".lof",
  ".lot",
  ".nav",
  ".snm",
  ".vrb",
  ".dvi",
];

export function classifyFolderFileKind(filename: string): FileKind | null {
  const lower = filename.toLowerCase();
  if (lower.startsWith(".") || lower === "thumbs.db") return null;
  if (IGNORED_EXTENSIONS.some((ext) => lower.endsWith(ext))) return null;
  if (lower.endsWith(".tex")) return "tex";
  if (lower.endsWith(".bib")) return "bib";
  if (TEXT_CODE_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return "sty";
  }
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

/**
 * Gently compresses raster images larger than 1.2 MB using canvas so they stay
 * crisp for LaTeX figures while staying comfortably below Vercel's 4.5 MB limit.
 */
async function readImageAssetDataUrl(file: File): Promise<string | null> {
  const lower = file.name.toLowerCase();
  const isRaster =
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp");

  if (file.size <= 1.2 * 1024 * 1024 || !isRaster || typeof document === "undefined") {
    if (file.size > 2.5 * 1024 * 1024) return null;
    return readFileAsDataUrl(file);
  }

  try {
    const rawUrl = await readFileAsDataUrl(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = rawUrl;
    });

    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return rawUrl.length < 3_000_000 ? rawUrl : null;

    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const mime = lower.endsWith(".png") ? "image/png" : "image/jpeg";
    let compressed = canvas.toDataURL(mime, 0.85);
    if (compressed.length > 2_400_000) {
      compressed = canvas.toDataURL("image/jpeg", 0.78);
    }
    return compressed.length <= 2_800_000 ? compressed : null;
  } catch {
    return file.size <= 2 * 1024 * 1024 ? readFileAsDataUrl(file) : null;
  }
}

export interface FolderUploadResult {
  projectId: string;
  projectName: string;
  state: PersistedWorkspaceState;
  projects?: ProjectSummary[];
  skippedLargeCount: number;
}

/**
 * Parses a browser FileList from a folder upload (`webkitdirectory`) and saves
 * it to `/api/workspace` in safe <= 2 MB batches so it NEVER triggers Vercel's
 * 4.5 MB serverless request payload limit (HTTP 413).
 */
export async function uploadProjectFolderChunked(params: {
  fileList: FileList;
  userId: string;
  ownerName: string;
  theme: ThemeMode;
  onProgress?: (message: string) => void;
}): Promise<FolderUploadResult> {
  const { fileList, userId, ownerName, theme, onProgress } = params;
  const files = Array.from(fileList);
  if (files.length === 0) {
    throw new Error("Folder kosong — tidak ada file yang dipilih.");
  }

  const firstRel =
    (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath ||
    files[0].name;
  const rootFolderName = firstRel.includes("/")
    ? firstRel.split("/")[0]
    : "Proyek Unggahan";

  const textFiles: Array<Omit<ProjectFile, "rawFile">> = [];
  const binaryAssets: Array<Omit<ProjectFile, "rawFile">> = [];
  const foldersSet = new Set<string>();
  let skippedLargeCount = 0;

  onProgress?.(`Membaca ${files.length} file dari folder "${rootFolderName}"...`);

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const rel =
      (f as File & { webkitRelativePath?: string }).webkitRelativePath ||
      f.name;
    const parts = rel.split("/").filter(Boolean);
    if (parts.some((seg) => IGNORED_DIRS.has(seg))) continue;

    const kind = classifyFolderFileKind(f.name);
    if (!kind) continue;

    // Strip top-level folder name so internal subfolders stay intact
    const subParts = parts.length > 1 ? parts.slice(1, -1) : [];
    const folder = subParts.length > 0 ? subParts.join("/") : undefined;
    if (folder) foldersSet.add(folder);

    const safeStem = f.name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 28) || "file";
    const id = `file-${Date.now()}-${i}-${safeStem}`;

    if (
      kind === "tex" ||
      kind === "bib" ||
      kind === "sty" ||
      TEXT_CODE_EXTENSIONS.some((ext) => f.name.toLowerCase().endsWith(ext))
    ) {
      if (f.size > 2 * 1024 * 1024) {
        skippedLargeCount++;
        continue;
      }
      const content = await f.text();
      textFiles.push({
        id,
        name: f.name,
        kind,
        folder,
        content,
        sizeBytes: f.size,
      });
    } else if (kind === "image") {
      const dataUrl = await readImageAssetDataUrl(f);
      if (!dataUrl) {
        skippedLargeCount++;
        continue;
      }
      binaryAssets.push({
        id,
        name: f.name,
        kind: "image",
        folder,
        assetUrl: dataUrl,
        sizeBytes: f.size,
      });
    } else if (kind === "asset-pdf") {
      // Allow figure PDFs up to 1.8 MB inline; skip huge PDFs with notice
      if (f.size <= 1.8 * 1024 * 1024) {
        const dataUrl = await readFileAsDataUrl(f);
        binaryAssets.push({
          id,
          name: f.name,
          kind: "asset-pdf",
          folder,
          assetUrl: dataUrl,
          sizeBytes: f.size,
        });
      } else {
        skippedLargeCount++;
      }
    }
  }

  if (textFiles.length === 0 && binaryAssets.length === 0) {
    throw new Error(
      "Tidak ditemukan file LaTeX (.tex, .bib, .sty, .cls) atau gambar pada folder yang dipilih."
    );
  }

  const allFiles = [...textFiles, ...binaryAssets];
  const mainTex =
    allFiles.find(
      (f) => f.kind === "tex" && f.name.toLowerCase() === "main.tex"
    ) ??
    allFiles.find(
      (f) => f.kind === "tex" && (f.content || "").includes("\\begin{document}")
    ) ??
    allFiles.find((f) => f.kind === "tex") ??
    allFiles[0];

  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  const newId = `proj_${safeUid}_${Date.now()}`;

  const openTabIds = allFiles
    .filter((f) => f.kind === "tex" || f.kind === "bib")
    .slice(0, 5)
    .map((f) => f.id);

  // Phase 1: Save project shell + text files first (guaranteed small payload)
  const initialFiles =
    textFiles.length > 0 ? textFiles : binaryAssets.slice(0, 1);
  const remainingAssets =
    textFiles.length > 0 ? binaryAssets : binaryAssets.slice(1);

  const initialPayload: PersistedWorkspaceState & { ownerName: string } = {
    projectId: newId,
    projectName: rootFolderName,
    projectFolderPath: null,
    pdfFolderPath: null,
    latexFiles: initialFiles,
    latexFolders: Array.from(foldersSet).sort(),
    referencePdfs: [],
    pdfFolders: [],
    openTabIds: openTabIds.length > 0 ? openTabIds : [mainTex.id],
    activeEditorFileId: mainTex.id,
    lastActiveTexId: mainTex.id,
    mainDocumentFileId: mainTex.id,
    selectedPdfId: null,
    theme,
    paneOrder: ["sidebar", "editor", "viewer"],
    paneWidths: { sidebar: 21, editor: 41, viewer: 38 },
    splitRatio: 50,
    ownerName,
  };

  onProgress?.(
    `Menyimpan struktur proyek (${initialFiles.length} file teks)...`
  );

  const headers = {
    "Content-Type": "application/json",
    "x-citetrace-user-id": userId,
  };

  const initRes = await fetch("/api/workspace", {
    method: "POST",
    headers,
    body: JSON.stringify(initialPayload),
  });

  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => "");
    let msg = `Gagal menyimpan proyek (HTTP ${initRes.status}).`;
    try {
      const parsed = JSON.parse(errText) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      if (initRes.status === 413) {
        msg = "Ukuran file teks terlalu besar untuk diunggah sekaligus.";
      }
    }
    throw new Error(msg);
  }

  const initSaved = (await initRes.json()) as {
    projectId?: string;
    projects?: ProjectSummary[];
  };
  const resolvedProjectId = initSaved.projectId || newId;

  // Phase 2: Upload binary assets in safe <= 2.0 MB batches
  if (remainingAssets.length > 0) {
    const MAX_BATCH_BYTES = 2_000_000;
    let batch: Array<Omit<ProjectFile, "rawFile">> = [];
    let batchBytes = 0;
    let uploadedAssets = 0;

    const flushBatch = async () => {
      if (batch.length === 0) return;
      onProgress?.(
        `Mengunggah aset gambar/PDF (${uploadedAssets + batch.length}/${remainingAssets.length})...`
      );
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "upsert_files",
          projectId: resolvedProjectId,
          files: batch,
        }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errData.error ||
            `Gagal mengunggah batch aset (HTTP ${res.status}).`
        );
      }
      uploadedAssets += batch.length;
      batch = [];
      batchBytes = 0;
    };

    for (const asset of remainingAssets) {
      const estSize = (asset.assetUrl?.length ?? 0) + 512;
      if (batch.length > 0 && batchBytes + estSize > MAX_BATCH_BYTES) {
        await flushBatch();
      }
      batch.push(asset);
      batchBytes += estSize;
    }
    await flushBatch();
  }

  return {
    projectId: resolvedProjectId,
    projectName: rootFolderName,
    state: {
      ...initialPayload,
      projectId: resolvedProjectId,
      latexFiles: allFiles,
    },
    projects: initSaved.projects,
    skippedLargeCount,
  };
}

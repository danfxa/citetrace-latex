import { NextRequest, NextResponse } from "next/server";
import { execFile } from "child_process";
import crypto from "crypto";
import {
  access,
  constants,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";
import { isSupabaseEnabled, supabaseFetch } from "@/lib/collaborationStore";

export const runtime = "nodejs";
export const maxDuration = 60;

const execFileAsync = promisify(execFile);

const ASSETS_DIR = path.join(process.cwd(), ".workspace_data", "assets");

const PDFLATEX_CANDIDATES = [
  "pdflatex",
  "/Library/TeX/texbin/pdflatex",
  "/opt/homebrew/bin/pdflatex",
  "/usr/local/bin/pdflatex",
];

const TECTONIC_CANDIDATES = [
  "tectonic",
  "/opt/homebrew/bin/tectonic",
  "/usr/local/bin/tectonic",
];

// Cache resolved binary paths across requests to avoid spawning `which` on every compile
const executableCache = new Map<string, string | null>();

// Small in-memory LRU cache for compiled PDFs keyed by content hash
const COMPILE_CACHE_MAX = 12;
const compileResultCache = new Map<
  string,
  { pdf: Buffer; engineUsed: string }
>();

function getCachedCompile(key: string) {
  const hit = compileResultCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  compileResultCache.delete(key);
  compileResultCache.set(key, hit);
  return hit;
}

function setCachedCompile(
  key: string,
  value: { pdf: Buffer; engineUsed: string }
) {
  if (compileResultCache.size >= COMPILE_CACHE_MAX) {
    const oldestKey = compileResultCache.keys().next().value;
    if (oldestKey) compileResultCache.delete(oldestKey);
  }
  compileResultCache.set(key, value);
}

interface AuxiliaryProjectFile {
  name: string;
  folder?: string;
  kind?: string;
  content?: string;
  storedAssetName?: string;
  localPath?: string;
  base64Content?: string;
}

interface BinaryAssetBuffer {
  name: string;
  folder?: string;
  sourcePath?: string;
  bytes?: Buffer;
  base64?: string;
}

async function findExecutable(candidates: string[]): Promise<string | null> {
  const cacheKey = candidates[0];
  if (executableCache.has(cacheKey)) {
    return executableCache.get(cacheKey) ?? null;
  }

  for (const candidate of candidates) {
    if (candidate.includes("/")) {
      try {
        await access(candidate, constants.X_OK);
        executableCache.set(cacheKey, candidate);
        return candidate;
      } catch {
        continue;
      }
    } else {
      try {
        const { stdout } = await execFileAsync("which", [candidate]);
        const resolved = stdout.trim();
        if (resolved) {
          executableCache.set(cacheKey, resolved);
          return resolved;
        }
      } catch {
        continue;
      }
    }
  }
  executableCache.set(cacheKey, null);
  return null;
}

const RERUN_PATTERN =
  /Rerun to get|Label\(s\) may have changed|Citation .* undefined|Table widths have changed|Please \(re\)run/i;

async function compileWithPdflatex(
  pdflatexBin: string,
  buildDir: string,
  entryTexName: string,
  texContent: string,
  hasBib: boolean
): Promise<Buffer> {
  const binDir = path.dirname(pdflatexBin);
  const entryStem = entryTexName.replace(/\.tex$/i, "");
  const env = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ""}`,
  };

  const pdflatexArgs = [
    "-interaction=nonstopmode",
    "-halt-on-error",
    "-no-shell-escape",
    entryTexName,
  ];

  // Pass 1
  const pass1 = await execFileAsync(pdflatexBin, pdflatexArgs, {
    cwd: buildDir,
    env,
    timeout: 25000,
    maxBuffer: 10 * 1024 * 1024,
  });

  let needsRerun = RERUN_PATTERN.test(pass1.stdout || "");

  // Run BibTeX only if bibliography is actually referenced
  const usesBib = hasBib && /\\cite|\\bibliography|\\addbibresource/.test(texContent);
  if (usesBib) {
    const bibtexBin = path.join(binDir, "bibtex");
    await execFileAsync(bibtexBin, [entryStem], {
      cwd: buildDir,
      env,
      timeout: 15000,
      maxBuffer: 5 * 1024 * 1024,
    }).catch(() => {});

    // Pass 2 (incorporate .bbl)
    const pass2 = await execFileAsync(pdflatexBin, pdflatexArgs, {
      cwd: buildDir,
      env,
      timeout: 25000,
      maxBuffer: 10 * 1024 * 1024,
    });
    needsRerun = RERUN_PATTERN.test(pass2.stdout || "");
  }

  // Only run final pass if LaTeX actually requested a rerun for cross-references/citations
  if (needsRerun) {
    await execFileAsync(pdflatexBin, pdflatexArgs, {
      cwd: buildDir,
      env,
      timeout: 25000,
      maxBuffer: 10 * 1024 * 1024,
    });
  }

  return readFile(path.join(buildDir, `${entryStem}.pdf`));
}

async function compileWithTectonic(
  tectonicBin: string,
  buildDir: string,
  entryTexName: string
): Promise<Buffer> {
  const entryStem = entryTexName.replace(/\.tex$/i, "");
  await execFileAsync(tectonicBin, ["-X", "compile", entryTexName], {
    cwd: buildDir,
    timeout: 60000,
  });
  return readFile(path.join(buildDir, `${entryStem}.pdf`));
}

async function compileWithCloudTexlive(
  entryTexName: string,
  texContent: string,
  textAuxFiles: AuxiliaryProjectFile[],
  binaryAssets: BinaryAssetBuffer[]
): Promise<Buffer> {
  const resources: Array<{
    main?: boolean;
    path: string;
    content?: string;
    file?: string;
  }> = [{ main: true, path: entryTexName, content: texContent }];

  const addedPaths = new Set<string>([entryTexName]);

  // 1. Add text files (.tex, .bib, .sty, .cls)
  for (const aux of textAuxFiles) {
    const safeAuxName = path.basename(aux.name);
    if (!safeAuxName) continue;
    const textVal = aux.content ?? "";

    if (!addedPaths.has(safeAuxName)) {
      addedPaths.add(safeAuxName);
      resources.push({ path: safeAuxName, content: textVal });
    }
    const cleanFolder = aux.folder?.replace(/[^a-zA-Z0-9_\- /]/g, "").trim();
    if (cleanFolder) {
      const relPath = `${cleanFolder}/${safeAuxName}`;
      if (!addedPaths.has(relPath)) {
        addedPaths.add(relPath);
        resources.push({ path: relPath, content: textVal });
      }
    }
  }

  // 2. Add binary image/PDF assets (Base64 encoded for TeXLive REST API)
  for (const asset of binaryAssets) {
    const safeName = path.basename(asset.name);
    if (!safeName) continue;
    let base64Data = asset.base64;
    if (!base64Data) {
      let rawBytes = asset.bytes;
      if (!rawBytes && asset.sourcePath) {
        try {
          rawBytes = await readFile(asset.sourcePath);
        } catch {
          continue;
        }
      }
      if (!rawBytes) continue;
      base64Data = rawBytes.toString("base64");
    }

    if (!addedPaths.has(safeName)) {
      addedPaths.add(safeName);
      resources.push({ path: safeName, file: base64Data });
    }
    const cleanFolder = asset.folder?.replace(/[^a-zA-Z0-9_\- /]/g, "").trim();
    if (cleanFolder) {
      const relPath = `${cleanFolder}/${safeName}`;
      if (!addedPaths.has(relPath)) {
        addedPaths.add(relPath);
        resources.push({ path: relPath, file: base64Data });
      }
    }
  }

  // 3. Alias \bibliography{...} if needed
  const bibFiles = textAuxFiles.filter((f) =>
    f.name.toLowerCase().endsWith(".bib")
  );
  const bibMatch = /\\bibliography\{([^}]+)\}/.exec(texContent);
  if (bibMatch && bibFiles.length > 0) {
    const requestedBibs = bibMatch[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const reqBib of requestedBibs) {
      const reqFilename = reqBib.endsWith(".bib") ? reqBib : `${reqBib}.bib`;
      if (!addedPaths.has(reqFilename)) {
        resources.push({
          path: reqFilename,
          content: bibFiles[0].content ?? "",
        });
        addedPaths.add(reqFilename);
      }
    }
  }

  const needsXelatex =
    /\\usepackage(?:\[[^\]]*\])?\{(?:fontspec|polyglossia|xeCJK)\}|\\setmainfont|\\setsansfont/.test(
      texContent
    );
  const compiler = needsXelatex ? "xelatex" : "pdflatex";

  const response = await fetch("https://latex.ytotech.com/builds/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      compiler,
      resources,
    }),
  });

  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok || !contentType.includes("application/pdf")) {
    const errorDetail = await response.text().catch(() => "");
    let formattedError = errorDetail.slice(0, 1500) || response.statusText;
    try {
      const parsed = JSON.parse(errorDetail) as {
        error?: string;
        log_files?: Record<string, string>;
      };
      const logContent = parsed.log_files
        ? Object.values(parsed.log_files).join("\n")
        : "";
      if (logContent) {
        const lines = logContent.split(/\r?\n/);
        const errorSnippets: string[] = [];
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (
            line.startsWith("!") ||
            /^.+?:\d+:\s/.test(line) ||
            /LaTeX Error:|Fatal error|Emergency stop|File `.*' not found/i.test(
              line
            )
          ) {
            errorSnippets.push(lines.slice(i, Math.min(lines.length, i + 4)).join("\n"));
            if (errorSnippets.length >= 6) break;
          }
        }
        formattedError =
          errorSnippets.length > 0
            ? errorSnippets.join("\n---\n")
            : logContent.slice(-1500);
      }
    } catch {
      // Keep raw error detail
    }
    throw new Error(
      `LaTeX compilation error (${entryTexName}, engine: ${compiler}):\n${formattedError}`
    );
  }

  return Buffer.from(await response.arrayBuffer());
}

/**
 * Compiles the active `.tex` editor tab along with all supporting `.tex`, `.bib`,
 * image (`.png`, `.jpg`, `.svg`, `.eps`), and figure `.pdf` assets in the project.
 */
async function compileWithSelfHostedWorker(
  workerUrl: string,
  entryTexName: string,
  texContent: string,
  textAuxFiles: AuxiliaryProjectFile[],
  binaryAssets: BinaryAssetBuffer[]
): Promise<{ pdf: Buffer; engineUsed: string }> {
  const endpoint = `${workerUrl.replace(/\/+$/, "")}/compile`;
  const token = process.env.TEX_WORKER_TOKEN?.trim();

  const serializedBinaries = await Promise.all(
    binaryAssets.map(async (asset) => {
      let base64 = asset.base64;
      if (!base64 && asset.bytes) {
        base64 = asset.bytes.toString("base64");
      } else if (!base64 && asset.sourcePath) {
        try {
          const buf = await readFile(asset.sourcePath);
          base64 = buf.toString("base64");
        } catch {
          return null;
        }
      }
      if (!base64) return null;
      return { name: asset.name, folder: asset.folder, base64 };
    })
  );

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      activeFileName: entryTexName,
      texContent,
      textAuxFiles: textAuxFiles.map((f) => ({
        name: f.name,
        folder: f.folder,
        content: f.content ?? "",
      })),
      binaryAssets: serializedBinaries.filter(Boolean),
    }),
    signal: AbortSignal.timeout(55_000),
  });

  if (!res.ok) {
    const errPayload = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(
      errPayload?.error ||
        `Self-hosted TeX worker failed (HTTP ${res.status}).`
    );
  }

  const pdf = Buffer.from(await res.arrayBuffer());
  const engineUsed = res.headers.get("x-latex-engine") || "self-hosted-tex";
  return { pdf, engineUsed };
}

export async function POST(req: NextRequest) {
  let buildDir: string | null = null;
  const startedAt = Date.now();

  try {
    const {
      projectId,
      activeFileName,
      texContent,
      bibContent,
      projectFiles = [],
    } = (await req.json()) as {
      projectId?: string;
      activeFileName?: string;
      texContent?: string;
      bibContent?: string;
      projectFiles?: AuxiliaryProjectFile[];
    };

    if (!texContent || !texContent.trim()) {
      return NextResponse.json(
        { error: "Konten file LaTeX aktif masih kosong." },
        { status: 400 }
      );
    }

    const rawEntryName = path.basename(activeFileName || "main.tex");
    const entryTexName = rawEntryName.toLowerCase().endsWith(".tex")
      ? rawEntryName
      : `${rawEntryName}.tex`;
    const entryStem = entryTexName.replace(/\.tex$/i, "");

    const textAuxFiles: AuxiliaryProjectFile[] = [];
    const binaryAssets: BinaryAssetBuffer[] = [];

    // Resolve binary asset paths (or direct base64 from browser in cloud mode)
    await Promise.all(
      projectFiles.map(async (pf) => {
        const isBinaryKind = pf.kind === "image" || pf.kind === "asset-pdf";
        if (pf.base64Content) {
          const cleanB64 = pf.base64Content.includes(",")
            ? pf.base64Content.split(",")[1]
            : pf.base64Content;
          if (cleanB64) {
            binaryAssets.push({
              name: pf.name,
              folder: pf.folder,
              base64: cleanB64,
              bytes: Buffer.from(cleanB64, "base64"),
            });
          }
        } else if (pf.localPath && isBinaryKind) {
          try {
            await access(pf.localPath, constants.R_OK);
            binaryAssets.push({
              name: pf.name,
              folder: pf.folder,
              sourcePath: pf.localPath,
            });
          } catch {
            // Asset missing on disk; skip gracefully
          }
        } else if (pf.storedAssetName) {
          const safeStored = path.basename(pf.storedAssetName);
          const candidatePath = path.join(ASSETS_DIR, safeStored);
          try {
            await access(candidatePath, constants.R_OK);
            binaryAssets.push({
              name: pf.name,
              folder: pf.folder,
              sourcePath: candidatePath,
            });
          } catch {
            // Asset missing on disk; skip gracefully
          }
        } else if (!isBinaryKind) {
          // NEVER push binary image/PDF files into textAuxFiles (would write 0-byte corrupt files!)
          textAuxFiles.push(pf);
        }
      })
    );

    // Server-side Supabase asset hydration: loads project images/PDF figures directly
    // from Supabase so the browser never has to re-upload huge base64 payloads over Vercel's 4.5 MB limit.
    if (projectId && isSupabaseEnabled()) {
      try {
        const cleanPid = projectId.replace(/[^a-zA-Z0-9_-]/g, "");
        if (cleanPid) {
          const existingBinaryKeys = new Set(
            binaryAssets.map(
              (a) => `${(a.folder ?? "").toLowerCase()}/${a.name.toLowerCase()}`
            )
          );
          const dbAssets = (await supabaseFetch("project_files", {
            query: `project_id=eq.${encodeURIComponent(cleanPid)}&kind=in.(image,asset-pdf)&select=name,folder,kind,storage_key&limit=200`,
          })) as Array<{
            name?: string;
            folder?: string | null;
            kind?: string;
            storage_key?: string | null;
          }>;

          for (const row of dbAssets ?? []) {
            if (!row.name || !row.storage_key) continue;
            const folder = row.folder ?? undefined;
            const key = `${(folder ?? "").toLowerCase()}/${row.name.toLowerCase()}`;
            if (existingBinaryKeys.has(key)) continue;

            if (row.storage_key.startsWith("data:") && row.storage_key.includes(",")) {
              const cleanB64 = row.storage_key.split(",")[1];
              if (cleanB64) {
                existingBinaryKeys.add(key);
                binaryAssets.push({
                  name: row.name,
                  folder,
                  base64: cleanB64,
                  bytes: Buffer.from(cleanB64, "base64"),
                });
              }
            }
          }
        }
      } catch {
        // Non-fatal: proceed with any inline/disk assets already resolved
      }
    }

    if (
      bibContent &&
      bibContent.trim() &&
      !textAuxFiles.some((f) => f.name.toLowerCase().endsWith(".bib"))
    ) {
      textAuxFiles.push({ name: "references.bib", content: bibContent });
    }

    // Compute deterministic build hash for instant cache hits on unchanged re-compiles
    const hasher = crypto.createHash("sha256");
    hasher.update(entryTexName).update("\0").update(texContent).update("\0");
    for (const f of [...textAuxFiles].sort((a, b) => a.name.localeCompare(b.name))) {
      hasher
        .update(f.folder ?? "")
        .update("/")
        .update(f.name)
        .update("\0")
        .update(f.content ?? "")
        .update("\0");
    }
    for (const a of [...binaryAssets].sort((a, b) => a.name.localeCompare(b.name))) {
      hasher
        .update(a.folder ?? "")
        .update("/")
        .update(a.name)
        .update("\0")
        .update(a.sourcePath ?? (a.base64 ? `b64:${a.base64.length}:${a.base64.slice(0, 32)}` : ""))
        .update("\0");
    }
    const buildHash = hasher.digest("hex");

    const cached = getCachedCompile(buildHash);
    if (cached) {
      return new NextResponse(new Uint8Array(cached.pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="${entryStem}.pdf"`,
          "X-Latex-Engine": cached.engineUsed,
          "X-Compiled-File": entryTexName,
          "X-Compile-Cache": "HIT",
          "X-Compile-Time-Ms": String(Date.now() - startedAt),
        },
      });
    }

    buildDir = await mkdtemp(path.join(os.tmpdir(), "citetrace-tex-"));
    const dir = buildDir;

    // Write supporting text files (.tex, .bib, .sty, .cls) in parallel
    const writtenNames = new Set<string>([entryTexName]);
    const writeTasks: Promise<unknown>[] = [
      writeFile(path.join(dir, entryTexName), texContent, "utf-8"),
    ];

    for (const file of textAuxFiles) {
      const safeName = path.basename(file.name);
      if (!safeName || safeName === entryTexName) continue;
      const content = file.content ?? "";
      writtenNames.add(safeName);
      writeTasks.push(writeFile(path.join(dir, safeName), content, "utf-8"));

      const cleanFolder = file.folder?.replace(/[^a-zA-Z0-9_\- /]/g, "").trim();
      if (cleanFolder) {
        const subDir = path.join(dir, cleanFolder);
        writeTasks.push(
          mkdir(subDir, { recursive: true }).then(() =>
            writeFile(path.join(subDir, safeName), content, "utf-8")
          )
        );
      }
    }

    // Symlink binary image & figure PDF assets into buildDir (zero-copy, instant)
    const linkOrCopyAsset = async (src: string, dest: string) => {
      try {
        await symlink(src, dest);
      } catch {
        const bytes = await readFile(src);
        await writeFile(dest, bytes);
      }
    };

    for (const asset of binaryAssets) {
      const safeName = path.basename(asset.name);
      if (!safeName) continue;
      const cleanFolder = asset.folder
        ?.replace(/[^a-zA-Z0-9_\- /]/g, "")
        .trim();

      if (asset.sourcePath) {
        const src = asset.sourcePath;
        writeTasks.push(linkOrCopyAsset(src, path.join(dir, safeName)));
        if (cleanFolder) {
          const subDir = path.join(dir, cleanFolder);
          writeTasks.push(
            mkdir(subDir, { recursive: true }).then(() =>
              linkOrCopyAsset(src, path.join(subDir, safeName))
            )
          );
        }
      } else if (asset.bytes || asset.base64) {
        const buf = asset.bytes ?? Buffer.from(asset.base64!, "base64");
        writeTasks.push(writeFile(path.join(dir, safeName), buf));
        if (cleanFolder) {
          const subDir = path.join(dir, cleanFolder);
          writeTasks.push(
            mkdir(subDir, { recursive: true }).then(() =>
              writeFile(path.join(subDir, safeName), buf)
            )
          );
        }
      }
    }

    const bibCandidates = textAuxFiles.filter((f) =>
      f.name.toLowerCase().endsWith(".bib")
    );
    const hasBib = bibCandidates.length > 0;
    const bibMatch = /\\bibliography\{([^}]+)\}/.exec(texContent);
    if (bibMatch && bibCandidates.length > 0) {
      for (const seg of bibMatch[1].split(",")) {
        const trimmed = seg.trim();
        if (!trimmed) continue;
        const expectedBib = trimmed.endsWith(".bib")
          ? trimmed
          : `${trimmed}.bib`;
        if (!writtenNames.has(expectedBib)) {
          writtenNames.add(expectedBib);
          writeTasks.push(
            writeFile(
              path.join(dir, expectedBib),
              bibCandidates[0].content ?? "",
              "utf-8"
            )
          );
        }
      }
    }

    await Promise.all(writeTasks);

    let compiledPdf: Buffer;
    let engineUsed = "pdflatex";

    const texWorkerUrl = process.env.TEX_WORKER_URL?.trim();
    const pdflatexBin = await findExecutable(PDFLATEX_CANDIDATES);

    if (texWorkerUrl) {
      const workerResult = await compileWithSelfHostedWorker(
        texWorkerUrl,
        entryTexName,
        texContent,
        textAuxFiles,
        binaryAssets
      );
      compiledPdf = workerResult.pdf;
      engineUsed = workerResult.engineUsed;
    } else if (pdflatexBin) {
      compiledPdf = await compileWithPdflatex(
        pdflatexBin,
        dir,
        entryTexName,
        texContent,
        hasBib
      );
    } else {
      const tectonicBin = await findExecutable(TECTONIC_CANDIDATES);
      if (tectonicBin) {
        engineUsed = "tectonic";
        compiledPdf = await compileWithTectonic(tectonicBin, dir, entryTexName);
      } else {
        engineUsed = "texlive-cloud";
        compiledPdf = await compileWithCloudTexlive(
          entryTexName,
          texContent,
          textAuxFiles,
          binaryAssets
        );
      }
    }

    setCachedCompile(buildHash, { pdf: compiledPdf, engineUsed });

    return new NextResponse(new Uint8Array(compiledPdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${entryStem}.pdf"`,
        "X-Latex-Engine": engineUsed,
        "X-Compiled-File": entryTexName,
        "X-Compile-Cache": "MISS",
        "X-Compile-Time-Ms": String(Date.now() - startedAt),
      },
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "LaTeX compilation failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    if (buildDir) {
      await rm(buildDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

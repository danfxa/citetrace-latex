import http from "node:http";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 4001);
const WORKER_TOKEN = (process.env.TEX_WORKER_TOKEN || "").trim();
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 25 * 1024 * 1024); // 25 MB
const COMPILE_TIMEOUT_MS = Number(process.env.COMPILE_TIMEOUT_MS || 45_000);
const MAX_CONCURRENT = Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS || 4));
const INC_CACHE_MAX_PROJECTS = Number(process.env.INC_CACHE_MAX_PROJECTS || 30);
const INC_CACHE_TTL_MS = Number(process.env.INC_CACHE_TTL_MS || 30 * 60 * 1000);
const INC_BASE_DIR = path.join(os.tmpdir(), "citetrace-inc");

const RERUN_PATTERN =
  /Rerun to get|Label\(s\) may have changed|Citation .* undefined|Table widths have changed|Please \(re\)run/i;

let activeJobs = 0;

/**
 * Persistent incremental build directories keyed by projectId.
 * Retains .aux, .bbl, .toc, .out across edits so ordinary text edits finish in 1 fast pdflatex pass!
 * Map<cacheKey, { dir, lastUsedAt, fileHashes: Map<relPath, sha256>, bibSignature: string, locked: boolean }>
 */
const incrementalProjects = new Map();

function sha256(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function sanitizeRelativeFolder(folder) {
  if (!folder || typeof folder !== "string") return "";
  return folder
    .replace(/\\/g, "/")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .map((seg) => seg.replace(/[^a-zA-Z0-9_\- ]/g, "_"))
    .join("/");
}

function sanitizeCacheKey(projectId) {
  if (!projectId || typeof projectId !== "string") return null;
  const cleaned = projectId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return cleaned.length >= 4 ? cleaned : null;
}

async function pruneIncrementalCache() {
  const now = Date.now();
  for (const [key, entry] of Array.from(incrementalProjects.entries())) {
    if (!entry.locked && now - entry.lastUsedAt > INC_CACHE_TTL_MS) {
      incrementalProjects.delete(key);
      await rm(entry.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
  while (incrementalProjects.size > INC_CACHE_MAX_PROJECTS) {
    let oldestKey = null;
    let oldestTs = Infinity;
    for (const [key, entry] of Array.from(incrementalProjects.entries())) {
      if (!entry.locked && entry.lastUsedAt < oldestTs) {
        oldestTs = entry.lastUsedAt;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    const victim = incrementalProjects.get(oldestKey);
    incrementalProjects.delete(oldestKey);
    if (victim) {
      await rm(victim.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function acquireBuildWorkspace(projectId) {
  const cacheKey = sanitizeCacheKey(projectId);
  if (cacheKey) {
    let entry = incrementalProjects.get(cacheKey);
    if (entry && !entry.locked) {
      entry.locked = true;
      entry.lastUsedAt = Date.now();
      return { dir: entry.dir, entry, isTemporary: false };
    }
    if (!entry) {
      await mkdir(INC_BASE_DIR, { recursive: true });
      const dir = path.join(INC_BASE_DIR, cacheKey);
      await mkdir(dir, { recursive: true });
      entry = {
        dir,
        lastUsedAt: Date.now(),
        fileHashes: new Map(),
        bibSignature: "",
        locked: true,
      };
      incrementalProjects.set(cacheKey, entry);
      pruneIncrementalCache().catch(() => {});
      return { dir, entry, isTemporary: false };
    }
  }

  // Fallback to isolated temporary workspace if no projectId or concurrent job on same project
  const dir = await mkdtemp(path.join(os.tmpdir(), "citetrace-worker-"));
  return { dir, entry: null, isTemporary: true };
}

async function writeIfChanged(buildDir, relPath, contentOrBuf, entry) {
  const digest = sha256(contentOrBuf);
  if (entry && entry.fileHashes.get(relPath) === digest) {
    return false;
  }
  const fullPath = path.join(buildDir, relPath);
  const parent = path.dirname(fullPath);
  if (parent !== buildDir) {
    await mkdir(parent, { recursive: true });
  }
  if (typeof contentOrBuf === "string") {
    await writeFile(fullPath, contentOrBuf, "utf-8");
  } else {
    await writeFile(fullPath, contentOrBuf);
  }
  if (entry) entry.fileHashes.set(relPath, digest);
  return true;
}

function selectEngine(texContent) {
  const needsXeLatex =
    /\\usepackage(?:\[[^\]]*\])?\{(?:fontspec|xeCJK|polyglossia|unicode-math)\}/i.test(
      texContent
    );
  return needsXeLatex ? "xelatex" : "pdflatex";
}

function extractCitationSignature(texContent, bibContents) {
  const cites = (texContent.match(/\\cite[a-zA-Z*]*?(?:\[[^\]]*\])*\{[^}]*\}/g) || [])
    .sort()
    .join("|");
  return sha256(`${cites}\0${bibContents.join("\0")}`);
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function runSanitizedTex(
  engine,
  buildDir,
  entryTexName,
  hasBib,
  options = {}
) {
  const { fastMode = false, bibChanged = true } = options;
  const entryStem = entryTexName.replace(/\.tex$/i, "");
  const safeEnv = {
    PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
    HOME: buildDir,
    TEXMFVAR: path.join(buildDir, ".texmf-var"),
    // Prevent TeX from reading or writing files outside the isolated job directory
    openin_any: "p",
    openout_any: "p",
  };

  const args = [
    "-interaction=nonstopmode",
    "-halt-on-error",
    "-no-shell-escape",
    entryTexName,
  ];

  const runPass = async () => {
    try {
      const { stdout, stderr } = await execFileAsync(engine, args, {
        cwd: buildDir,
        timeout: COMPILE_TIMEOUT_MS,
        maxBuffer: 10 * 1024 * 1024,
        env: safeEnv,
      });
      return `${stdout}\n${stderr}`;
    } catch (err) {
      const logPath = path.join(buildDir, `${entryStem}.log`);
      let logSnippet = "";
      try {
        const logText = await readFile(logPath, "utf-8");
        const lines = logText.split("\n");
        const errIdx = lines.findIndex((l) => l.startsWith("!"));
        logSnippet =
          errIdx >= 0
            ? lines.slice(Math.max(0, errIdx - 1), errIdx + 14).join("\n")
            : lines.slice(-25).join("\n");
      } catch {
        logSnippet = String(err?.stdout || err?.stderr || err?.message || "");
      }
      throw new Error(
        `LaTeX compilation error (${entryTexName}, engine: ${engine}):\n${logSnippet.trim()}`
      );
    }
  };

  const firstOut = await runPass();

  // Fast Mode: single pass only (uses existing .aux/.bbl if present in incremental cache)
  if (fastMode) {
    return readFile(path.join(buildDir, `${entryStem}.pdf`));
  }

  const bblExists = await fileExists(path.join(buildDir, `${entryStem}.bbl`));
  const shouldRunBibtex = hasBib && (bibChanged || !bblExists);

  if (shouldRunBibtex) {
    try {
      await execFileAsync("bibtex", [entryStem], {
        cwd: buildDir,
        timeout: 20_000,
        maxBuffer: 5 * 1024 * 1024,
        env: safeEnv,
      });
      const pass2Out = await runPass();
      if (RERUN_PATTERN.test(pass2Out)) {
        await runPass();
      }
    } catch {
      if (RERUN_PATTERN.test(firstOut)) {
        await runPass();
      }
    }
  } else if (RERUN_PATTERN.test(firstOut)) {
    await runPass();
  }

  return readFile(path.join(buildDir, `${entryStem}.pdf`));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Payload exceeds MAX_BODY_BYTES limit."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    return sendJson(res, 200, {
      ok: true,
      service: "citetrace-tex-worker",
      activeJobs,
      maxConcurrent: MAX_CONCURRENT,
      cachedProjects: incrementalProjects.size,
    });
  }

  if (req.method !== "POST" || req.url !== "/compile") {
    return sendJson(res, 404, { error: "Not found." });
  }

  if (WORKER_TOKEN) {
    const authHeader = req.headers.authorization || "";
    if (authHeader !== `Bearer ${WORKER_TOKEN}`) {
      return sendJson(res, 401, { error: "Unauthorized worker token." });
    }
  }

  if (activeJobs >= MAX_CONCURRENT) {
    return sendJson(res, 429, {
      error: "TeX worker busy. Please retry in a few seconds.",
    });
  }

  let workspace = null;
  activeJobs++;
  const startedAt = Date.now();

  try {
    const body = await readJsonBody(req);
    const texContent = typeof body.texContent === "string" ? body.texContent : "";
    if (!texContent.trim()) {
      return sendJson(res, 400, { error: "texContent is required." });
    }

    const fastMode = Boolean(body.fastMode);
    const rawName = path.basename(body.activeFileName || "main.tex");
    const entryTexName = rawName.toLowerCase().endsWith(".tex")
      ? rawName
      : `${rawName}.tex`;

    workspace = await acquireBuildWorkspace(body.projectId);
    const { dir: buildDir, entry } = workspace;

    const tasks = [writeIfChanged(buildDir, entryTexName, texContent, entry)];

    const textAuxFiles = Array.isArray(body.textAuxFiles)
      ? body.textAuxFiles
      : [];
    let hasBib = false;
    const bibContents = [];

    for (const file of textAuxFiles) {
      if (!file || typeof file.name !== "string") continue;
      const safeName = path.basename(file.name);
      if (!safeName || safeName === entryTexName) continue;
      const content = typeof file.content === "string" ? file.content : "";
      if (safeName.toLowerCase().endsWith(".bib")) {
        hasBib = true;
        bibContents.push(content);
      }

      const cleanFolder = sanitizeRelativeFolder(file.folder);
      if (cleanFolder) {
        tasks.push(
          writeIfChanged(buildDir, `${cleanFolder}/${safeName}`, content, entry)
        );
      }
      tasks.push(writeIfChanged(buildDir, safeName, content, entry));
    }

    const binaryAssets = Array.isArray(body.binaryAssets)
      ? body.binaryAssets
      : [];
    for (const asset of binaryAssets) {
      if (!asset || typeof asset.name !== "string" || !asset.base64) continue;
      const safeName = path.basename(asset.name);
      if (!safeName) continue;
      const buf = Buffer.from(asset.base64, "base64");

      const cleanFolder = sanitizeRelativeFolder(asset.folder);
      if (cleanFolder) {
        tasks.push(
          writeIfChanged(buildDir, `${cleanFolder}/${safeName}`, buf, entry)
        );
      }
      tasks.push(writeIfChanged(buildDir, safeName, buf, entry));
    }

    await Promise.all(tasks);

    const engine = selectEngine(texContent);
    const nextBibSig = hasBib
      ? extractCitationSignature(texContent, bibContents)
      : "";
    const bibChanged = !entry || entry.bibSignature !== nextBibSig;

    let pdfBuf;
    try {
      pdfBuf = await runSanitizedTex(engine, buildDir, entryTexName, hasBib, {
        fastMode,
        bibChanged,
      });
    } catch (firstErr) {
      // If an incremental .aux/.toc became corrupted after a syntax error, clean aux artifacts and retry once!
      if (entry) {
        const stem = entryTexName.replace(/\.tex$/i, "");
        await Promise.all(
          [".aux", ".bbl", ".blg", ".toc", ".out", ".lof", ".lot", ".nav", ".snm"].map(
            (ext) => rm(path.join(buildDir, `${stem}${ext}`), { force: true }).catch(() => {})
          )
        );
        pdfBuf = await runSanitizedTex(engine, buildDir, entryTexName, hasBib, {
          fastMode,
          bibChanged: true,
        });
      } else {
        throw firstErr;
      }
    }

    if (entry && !fastMode) {
      entry.bibSignature = nextBibSig;
    }

    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": pdfBuf.length,
      "X-Latex-Engine": `self-hosted-${engine}${entry ? "-inc" : ""}`,
      "X-Compile-Mode": fastMode ? "fast" : "full",
      "X-Compile-Time-Ms": String(Date.now() - startedAt),
    });
    res.end(pdfBuf);
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : "Compilation failed.",
    });
  } finally {
    activeJobs = Math.max(0, activeJobs - 1);
    if (workspace) {
      if (workspace.entry) {
        workspace.entry.locked = false;
        workspace.entry.lastUsedAt = Date.now();
      } else if (workspace.isTemporary) {
        await rm(workspace.dir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `[citetrace-tex-worker] listening on :${PORT} (maxConcurrent=${MAX_CONCURRENT}, timeout=${COMPILE_TIMEOUT_MS}ms, incrementalCache=${INC_CACHE_MAX_PROJECTS})`
  );
});

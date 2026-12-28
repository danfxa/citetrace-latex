import http from "node:http";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 4001);
const WORKER_TOKEN = (process.env.TEX_WORKER_TOKEN || "").trim();
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 25 * 1024 * 1024); // 25 MB
const COMPILE_TIMEOUT_MS = Number(process.env.COMPILE_TIMEOUT_MS || 45_000);
const MAX_CONCURRENT = Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS || 4));

const RERUN_PATTERN =
  /Rerun to get|Label\(s\) may have changed|Citation .* undefined|Table widths have changed|Please \(re\)run/i;

let activeJobs = 0;

function sanitizeRelativeFolder(folder) {
  if (!folder || typeof folder !== "string") return "";
  return folder
    .replace(/\\/g, "/")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .map((seg) => seg.replace(/[^a-zA-Z0-9_\- ]/g, "_"))
    .join("/");
}

function selectEngine(texContent) {
  const needsXeLatex =
    /\\usepackage(?:\[[^\]]*\])?\{(?:fontspec|xeCJK|polyglossia|unicode-math)\}/i.test(
      texContent
    );
  return needsXeLatex ? "xelatex" : "pdflatex";
}

async function runSanitizedTex(engine, buildDir, entryTexName, hasBib) {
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

  if (hasBib) {
    try {
      await execFileAsync("bibtex", [entryStem], {
        cwd: buildDir,
        timeout: 20_000,
        maxBuffer: 5 * 1024 * 1024,
        env: safeEnv,
      });
      await runPass();
      await runPass();
    } catch {
      // Non-fatal if document has no \cite commands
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

  let buildDir = null;
  activeJobs++;
  const startedAt = Date.now();

  try {
    const body = await readJsonBody(req);
    const texContent = typeof body.texContent === "string" ? body.texContent : "";
    if (!texContent.trim()) {
      return sendJson(res, 400, { error: "texContent is required." });
    }

    const rawName = path.basename(body.activeFileName || "main.tex");
    const entryTexName = rawName.toLowerCase().endsWith(".tex")
      ? rawName
      : `${rawName}.tex`;

    buildDir = await mkdtemp(path.join(os.tmpdir(), "citetrace-worker-"));
    const tasks = [
      writeFile(path.join(buildDir, entryTexName), texContent, "utf-8"),
    ];

    const textAuxFiles = Array.isArray(body.textAuxFiles)
      ? body.textAuxFiles
      : [];
    let hasBib = false;

    for (const file of textAuxFiles) {
      if (!file || typeof file.name !== "string") continue;
      const safeName = path.basename(file.name);
      if (!safeName || safeName === entryTexName) continue;
      if (safeName.toLowerCase().endsWith(".bib")) hasBib = true;
      const content = typeof file.content === "string" ? file.content : "";
      tasks.push(writeFile(path.join(buildDir, safeName), content, "utf-8"));

      const cleanFolder = sanitizeRelativeFolder(file.folder);
      if (cleanFolder) {
        const subDir = path.join(buildDir, cleanFolder);
        tasks.push(
          mkdir(subDir, { recursive: true }).then(() =>
            writeFile(path.join(subDir, safeName), content, "utf-8")
          )
        );
      }
    }

    const binaryAssets = Array.isArray(body.binaryAssets)
      ? body.binaryAssets
      : [];
    for (const asset of binaryAssets) {
      if (!asset || typeof asset.name !== "string" || !asset.base64) continue;
      const safeName = path.basename(asset.name);
      if (!safeName) continue;
      const buf = Buffer.from(asset.base64, "base64");
      tasks.push(writeFile(path.join(buildDir, safeName), buf));

      const cleanFolder = sanitizeRelativeFolder(asset.folder);
      if (cleanFolder) {
        const subDir = path.join(buildDir, cleanFolder);
        tasks.push(
          mkdir(subDir, { recursive: true }).then(() =>
            writeFile(path.join(subDir, safeName), buf)
          )
        );
      }
    }

    await Promise.all(tasks);

    const engine = selectEngine(texContent);
    const pdfBuf = await runSanitizedTex(engine, buildDir, entryTexName, hasBib);

    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": pdfBuf.length,
      "X-Latex-Engine": `self-hosted-${engine}`,
      "X-Compile-Time-Ms": String(Date.now() - startedAt),
    });
    res.end(pdfBuf);
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : "Compilation failed.",
    });
  } finally {
    activeJobs = Math.max(0, activeJobs - 1);
    if (buildDir) {
      await rm(buildDir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `[citetrace-tex-worker] listening on :${PORT} (maxConcurrent=${MAX_CONCURRENT}, timeout=${COMPILE_TIMEOUT_MS}ms)`
  );
});

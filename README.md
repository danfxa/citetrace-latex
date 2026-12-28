# CiteTrace LaTeX

**CiteTrace LaTeX** is an open-source, self-hostable collaborative LaTeX workspace built for academic writing, scientific citation verification, interactive Beamer presentations, and PDF-only supervisor feedback.

- **License:** [MIT License](./LICENSE)
- **Live Demo:** [https://citetrace-latex.vercel.app](https://citetrace-latex.vercel.app)

---

## Key Features

1. **Dual Code & Visual LaTeX Editor**
   - Full Monaco LaTeX/BibTeX editor with syntax highlighting, file tree, live outline, and multi-file project support (`.tex`, `.bib`, `.sty`, `.cls`, images, scripts, datasets).
   - Beginner-friendly **Visual Editor** rendering an A4-like editable document with KaTeX math rendering, resolved `\ref`/`\eqref`, and figure bounding boxes—no raw LaTeX backslashes exposed while writing.
2. **Source-PDF Citation Tracing**
   - Upload reference `.pdf` papers and automatically link them to `.bib` entries.
   - Verify any `\cite{key}` claim against the uploaded source PDF with multi-column reading order extraction, automatic References/Bibliography filtering, and physical bounding-box highlights directly on the source PDF page.
   - Runs **100% locally** via deterministic BM25 matching when no external API key is configured, with optional semantic cross-language tracing support.
3. **Interactive Beamer Presentation Mode**
   - Automatically detects `\documentclass{beamer}` / `\begin{frame}` decks and provides a full-view presenter stage.
   - Includes a red laser pointer with trail, multi-color pen & highlighter drawing per slide, spotlight focus, blackout screen (`B`), slide grid overview (`G`), `\note{...}` speaker notes (`N`), and a built-in presenter timer.
4. **PDF-Only Supervisor Review Mode**
   - Invite supervisors with dedicated `CTS-...` tokens.
   - Supervisors see **only the compiled PDF** (no LaTeX source code or file tree) and can select any sentence to **Highlight** or **Strikethrough** with anchored revision notes, threaded replies, and resolved status.
   - Authors can inspect all supervisor marks directly over the PDF and jump straight to the corresponding `.tex` line.
5. **Token-Based Collaboration, Change History & ZIP Export**
   - Role-scoped invite tokens (`Editor`, `Supervisor`, `Viewer`), per-user isolated workspaces, file change logs with snapshot restore, and full `.zip` project backup export.

---

## Architecture

```text
citetrace-latex/
├── frontend/                   # Next.js 14 (App Router), Monaco, KaTeX, react-pdf
│   ├── Dockerfile              # Multi-stage production container
│   └── src/
│       ├── app/api/            # Workspace, Auth, Compile, PDF storage, Annotations, Citations
│       ├── components/         # Dashboard, Code/Visual Editor, PresentationMode, SupervisorPdfReview
│       └── lib/                # Citation parser, PDF extractor, Beamer detector, Storage adapters
├── tex-worker/                 # Sandboxed self-hosted TeX Live compilation microservice
│   ├── Dockerfile              # Non-root Debian + TeX Live (pdflatex, xelatex, bibtex)
│   └── server.mjs              # Isolated per-job builds (-no-shell-escape, openin_any=p, timeout)
├── backend/                    # Optional local Python FastAPI + PyMuPDF + SentenceTransformers service
├── supabase/                   # PostgreSQL schema for optional cloud persistence
├── docker-compose.yml          # One-command self-hosted deployment (frontend + sandboxed tex-worker)
├── DEPLOYMENT.md               # Cloud deployment guide (Vercel + Supabase)
├── SECURITY.md                 # Sandboxing & vulnerability reporting policy
└── CONTRIBUTING.md             # Contribution guidelines
```

---

## Quick Start

### Option 1: One-Command Self-Hosted Docker (Recommended for Campuses & Privacy)

Runs both the Next.js workspace and an isolated, network-disabled TeX Live compiler container—zero proprietary cloud dependencies required:

```bash
git clone https://github.com/danfxa/citetrace-latex.git
cd citetrace-latex
docker compose up --build
```

Open `http://localhost:3000`.

### Option 2: Local Development (Node.js)

Prerequisites: Node.js 20+ (and local `pdflatex` / TeX Live or `tectonic` for offline compilation).

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

### Option 3: Cloud Deployment (Vercel + Supabase)

See [DEPLOYMENT.md](./DEPLOYMENT.md) for deploying the frontend on Vercel with PostgreSQL + Storage persistence on Supabase (supports PDFs up to 50 MB via Signed Upload & Signed Download URLs).

---

## Technical Roadmap

- [x] Dual Code + KaTeX Visual LaTeX Editor
- [x] Multi-column PDF extraction & Bibliography exclusion for citation tracing
- [x] Full-view Interactive Beamer Presentation Mode
- [x] PDF-only Supervisor Review Mode (anchored highlights, strikethroughs, threaded feedback)
- [x] Sandboxed self-hosted TeX Live worker (`tex-worker/`) & Docker Compose stack
- [x] Direct Signed Upload & Signed Download URLs for large PDFs (up to 50 MB)
- [ ] Export/import Supervisor annotations in open standards (PDF XFDF & W3C Web Annotation JSON-LD)
- [ ] Enhanced offline/local semantic retrieval (ONNX / local open-weights embeddings)
- [ ] Keyboard navigation & WCAG accessibility improvements across the Visual Editor and PDF viewer
- [ ] Automated end-to-end test suite for LaTeX compilation, citation alignment, and annotation anchoring

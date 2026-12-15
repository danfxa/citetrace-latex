# CiteTrace LaTeX — Overleaf-Style Editor with AI Citation Tracking

A split-pane web-based LaTeX IDE where authors draft `.tex` manuscripts on the left, compile PDFs on the right, and **semantically verify `\cite{key}` claims** against uploaded source reference PDFs with exact physical bounding-box highlights.

## Project Architecture

```text
Latexeditor/
├── backend/                         # Python FastAPI NLP & PDF Coordinate Engine (Phase 3)
│   ├── requirements.txt
│   └── app/
│       ├── main.py                  # REST endpoints (/api/citations/verify, /api/references/*)
│       ├── models/schemas.py        # Pydantic models for BoundingBox & CandidateMatch
│       └── services/
│           ├── pdf_extractor.py     # PyMuPDF (fitz) column-aware sentence & per-line bbox extractor
│           ├── semantic_matcher.py  # SentenceTransformers (all-MiniLM-L6-v2) cosine matcher + cache
│           └── reference_store.py   # Citation key -> uploaded PDF registry & BibTeX auto-linker
└── frontend/                        # Next.js 14 + TailwindCSS + Monaco + react-pdf (Phases 1, 2, 4)
    ├── package.json
    └── src/
        ├── app/api/compile/route.ts # Node.js pdflatex + bibtex compilation endpoint
        ├── app/api/files/route.ts   # Node.js file storage endpoint
        ├── lib/latexLanguage.ts     # Custom Monaco LaTeX/BibTeX syntax highlighter & autocomplete
        ├── lib/citationParser.ts    # Cursor-aware sentence + \cite{key} extractor
        └── components/
            ├── WorkspaceLayout.tsx  # 3-pane IDE layout orchestrator
            ├── Sidebar/FileExplorer.tsx
            ├── Editor/LatexEditor.tsx
            └── Viewer/
                ├── PdfPane.tsx
                └── SourcePdfHighlighter.tsx
```

## Quick Start

### 1. Start the Python NLP & PDF Backend (Port 8000)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### 2. Start the Next.js Frontend (Port 3000)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`:
1. Upload a reference `.pdf` in the left **Reference Manager** pane and bind its citation key (e.g., `vaswani2017`).
2. Click inside any sentence containing `\cite{vaswani2017}` in the Monaco LaTeX editor.
3. Click **Verify Citation in Source** (or press `Cmd/Ctrl + Shift + V`) to locate the highest-similarity sentence in the source PDF and highlight its exact physical bounding boxes.

from __future__ import annotations

import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from app.models.schemas import (
    BatchMapRequest,
    BibAutoMatchRequest,
    BibAutoMatchResponse,
    CitationVerifyRequest,
    CitationVerifyResponse,
    ReferenceMappingResponse,
)
from app.services.pdf_extractor import PDFSentenceExtractor
from app.services.reference_store import ReferenceStore
from app.services.semantic_matcher import SemanticCitationMatcher

BASE_DIR = Path(__file__).resolve().parent.parent
STORAGE_DIR = BASE_DIR / "storage"
os.environ.setdefault("HF_HOME", str(STORAGE_DIR / "hf_cache"))

reference_store = ReferenceStore(storage_dir=STORAGE_DIR)
pdf_extractor = PDFSentenceExtractor()
semantic_matcher = SemanticCitationMatcher(
    model_name="all-MiniLM-L6-v2",
    cache_dir=STORAGE_DIR / "embedding_cache",
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Preload SentenceTransformer model in a background thread so the first AI Cek is fast
    warmup_thread = threading.Thread(target=semantic_matcher.warmup, daemon=True)
    warmup_thread.start()
    yield


app = FastAPI(
    title="CiteTrace AI — NLP & Citation Tracking Engine",
    description="Semantic citation verification and PDF coordinate extraction service.",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check() -> dict:
    return {
        "status": "ok",
        "model": semantic_matcher.model_name,
        "indexed_pdfs": len(reference_store.list_pdfs()),
    }


@app.get("/api/references", response_model=ReferenceMappingResponse)
def list_references() -> ReferenceMappingResponse:
    return ReferenceMappingResponse(
        mappings=reference_store.mappings,
        available_pdfs=reference_store.list_pdfs(),
    )


@app.post("/api/references/upload", response_model=ReferenceMappingResponse)
async def upload_reference_pdf(
    file: UploadFile = File(...),
    citation_key: Optional[str] = Form(default=None),
) -> ReferenceMappingResponse:
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are supported.")

    content = await file.read()
    reference_store.save_pdf(
        filename=file.filename, content=content, citation_key=citation_key
    )
    return ReferenceMappingResponse(
        mappings=reference_store.mappings,
        available_pdfs=reference_store.list_pdfs(),
    )


@app.post("/api/references/map", response_model=ReferenceMappingResponse)
def map_citation_key(
    citation_key: str = Form(...),
    pdf_filename: str = Form(...),
    local_path: Optional[str] = Form(default=None),
) -> ReferenceMappingResponse:
    try:
        reference_store.map_key_to_pdf(
            citation_key=citation_key,
            pdf_filename=pdf_filename,
            local_path=local_path,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    return ReferenceMappingResponse(
        mappings=reference_store.mappings,
        available_pdfs=reference_store.list_pdfs(),
    )


@app.post("/api/references/map-batch", response_model=ReferenceMappingResponse)
def map_citation_keys_batch(payload: BatchMapRequest) -> ReferenceMappingResponse:
    """Maps a batch of reference PDFs in one request with a single registry write."""
    reference_store.map_keys_batch(
        [
            (item.citation_key, item.pdf_filename, item.local_path)
            for item in payload.items
        ]
    )
    return ReferenceMappingResponse(
        mappings=reference_store.mappings,
        available_pdfs=reference_store.list_pdfs(),
    )


@app.get("/api/references/pdf/{filename}")
def get_reference_pdf(filename: str) -> FileResponse:
    safe_name = Path(filename).name
    pdf_path = reference_store.references_dir / safe_name
    if not pdf_path.exists():
        raise HTTPException(status_code=404, detail=f"PDF '{safe_name}' not found.")
    return FileResponse(pdf_path, media_type="application/pdf", filename=safe_name)


@app.post("/api/references/rename", response_model=ReferenceMappingResponse)
def rename_reference_pdf(
    old_filename: str = Form(...),
    new_filename: str = Form(...),
) -> ReferenceMappingResponse:
    try:
        reference_store.rename_pdf(old_filename, new_filename)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    return ReferenceMappingResponse(
        mappings=reference_store.mappings,
        available_pdfs=reference_store.list_pdfs(),
    )


@app.delete("/api/references/pdf/{filename}", response_model=ReferenceMappingResponse)
def delete_reference_pdf(filename: str) -> ReferenceMappingResponse:
    reference_store.delete_pdf(filename)
    return ReferenceMappingResponse(
        mappings=reference_store.mappings,
        available_pdfs=reference_store.list_pdfs(),
    )


@app.post("/api/references/auto-match", response_model=BibAutoMatchResponse)
def auto_match_references(payload: BibAutoMatchRequest) -> BibAutoMatchResponse:
    """
    Matches uploaded or folder-linked PDF files against BibTeX entries using filename,
    DOI, title, author, year, and PyMuPDF first-page text extraction.
    """
    explicit_items = (
        [(item.name, item.local_path) for item in payload.pdf_items]
        if payload.pdf_items
        else None
    )
    pdf_to_key = reference_store.auto_match_bibtex(
        bib_content=payload.bib_content,
        pdf_items=explicit_items,
    )
    return BibAutoMatchResponse(
        pdf_to_key=pdf_to_key,
        mappings=reference_store.mappings,
        available_pdfs=reference_store.list_pdfs(),
    )


@app.post("/api/citations/verify", response_model=CitationVerifyResponse)
def verify_citation(payload: CitationVerifyRequest) -> CitationVerifyResponse:
    """
    Phase 3 Core Endpoint:
    1. Resolves the uploaded or folder-linked source PDF mapped to `payload.citation_key`.
    2. Extracts all sentences and per-line bounding boxes via PyMuPDF (`fitz`).
    3. Computes semantic embeddings (`all-MiniLM-L6-v2`) and cosine similarity.
    4. Returns the top matched sentence, page number, and highlight coordinates.
    """
    try:
        pdf_path = reference_store.resolve_pdf_path(
            citation_key=payload.citation_key,
            explicit_filename=payload.pdf_filename,
            explicit_path=payload.pdf_path,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    sentences = pdf_extractor.extract_sentences(pdf_path)
    if not sentences:
        raise HTTPException(
            status_code=422,
            detail=f"Could not extract selectable text from '{pdf_path.name}'.",
        )

    cleaned_query, candidates = semantic_matcher.find_best_matches(
        draft_sentence=payload.draft_sentence,
        pdf_path=pdf_path,
        sentences=sentences,
        top_k=payload.top_k,
    )

    return CitationVerifyResponse(
        citation_key=payload.citation_key,
        pdf_filename=pdf_path.name,
        cleaned_query=cleaned_query,
        best_match=candidates[0],
        alternatives=candidates[1:],
        total_sentences_indexed=len(sentences),
    )

from __future__ import annotations

from typing import Dict, List, Optional
from pydantic import BaseModel, Field


class BoundingBox(BaseModel):
    """Physical and page-normalized coordinates of a text span on a PDF page."""

    x0: float = Field(..., description="Left X coordinate in PDF points")
    y0: float = Field(..., description="Top Y coordinate in PDF points")
    x1: float = Field(..., description="Right X coordinate in PDF points")
    y1: float = Field(..., description="Bottom Y coordinate in PDF points")
    nx0: float = Field(..., ge=0.0, le=1.0, description="Normalized left X [0..1]")
    ny0: float = Field(..., ge=0.0, le=1.0, description="Normalized top Y [0..1]")
    nx1: float = Field(..., ge=0.0, le=1.0, description="Normalized right X [0..1]")
    ny1: float = Field(..., ge=0.0, le=1.0, description="Normalized bottom Y [0..1]")


class SentenceSpan(BaseModel):
    """An extracted sentence from a source PDF along with its physical coordinates."""

    sentence_id: int
    page_number: int = Field(..., ge=1, description="1-indexed PDF page number")
    page_width: float
    page_height: float
    text: str
    union_bbox: BoundingBox = Field(
        ..., description="Overall bounding box enclosing the entire sentence"
    )
    line_bboxes: List[BoundingBox] = Field(
        default_factory=list,
        description="Tight per-line bounding boxes for multi-line sentence highlighting",
    )


class CandidateMatch(BaseModel):
    """A semantic similarity match candidate in the reference PDF."""

    rank: int
    similarity_score: float = Field(
        ..., description="Cosine similarity score in [-1.0, 1.0]"
    )
    page_number: int
    page_width: float
    page_height: float
    matched_sentence: str
    union_bbox: BoundingBox
    line_bboxes: List[BoundingBox]


class CitationVerifyRequest(BaseModel):
    """Request payload when a user clicks 'Verify Citation in Source'."""

    citation_key: str = Field(..., min_length=1, examples=["vaswani2017"])
    draft_sentence: str = Field(
        ...,
        min_length=3,
        examples=[
            r"The Transformer relies entirely on self-attention to compute representations \cite{vaswani2017}."
        ],
    )
    top_k: int = Field(default=3, ge=1, le=10)
    pdf_filename: Optional[str] = Field(
        default=None,
        description="Optional explicit PDF filename override if mapped on the client",
    )
    pdf_path: Optional[str] = Field(
        default=None,
        description="Optional local filesystem path to read an existing PDF directly without uploading",
    )


class CitationVerifyResponse(BaseModel):
    """Response returned to the frontend to scroll & highlight the matched sentence."""

    citation_key: str
    pdf_filename: str
    cleaned_query: str
    best_match: CandidateMatch
    alternatives: List[CandidateMatch] = Field(default_factory=list)
    total_sentences_indexed: int


class ReferenceMappingResponse(BaseModel):
    """Current registry of citation keys mapped to uploaded source PDFs."""

    mappings: Dict[str, str]
    available_pdfs: List[str]


class PdfSourceItem(BaseModel):
    """Descriptor for a reference PDF (either uploaded or linked from a local folder)."""

    name: str
    local_path: Optional[str] = None


class BatchMapItem(BaseModel):
    citation_key: str = Field(..., min_length=1)
    pdf_filename: str = Field(..., min_length=1)
    local_path: Optional[str] = None


class BatchMapRequest(BaseModel):
    items: List[BatchMapItem] = Field(default_factory=list)


class BibAutoMatchRequest(BaseModel):
    """Request payload containing combined .bib content for automatic PDF-to-citation matching."""

    bib_content: str = Field(default="")
    pdf_items: List[PdfSourceItem] = Field(
        default_factory=list,
        description="Optional explicit list of project PDFs including linked local folder paths",
    )


class BibAutoMatchResponse(BaseModel):
    """Result of automatic matching between uploaded/linked PDFs and BibTeX entries."""

    pdf_to_key: Dict[str, str] = Field(
        default_factory=dict,
        description="Map of pdf_filename (or local_path) -> matched BibTeX citation_key",
    )
    mappings: Dict[str, str]
    available_pdfs: List[str]

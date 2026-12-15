from __future__ import annotations

import re
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Tuple

import fitz  # PyMuPDF

from app.models.schemas import BoundingBox, SentenceSpan

_RE_SINGLE_INITIAL = re.compile(r"[A-Z]\.")
_RE_MULTI_INITIAL = re.compile(r"(?:[A-Za-z]\.){2,}")
_RE_WHITESPACE = re.compile(r"\s+")

# Common academic abbreviations that end with a period but do NOT terminate a sentence.
ACADEMIC_ABBREVIATIONS = {
    "al.",
    "fig.",
    "figs.",
    "eq.",
    "eqs.",
    "sec.",
    "secs.",
    "tab.",
    "tabs.",
    "ref.",
    "refs.",
    "e.g.",
    "i.e.",
    "vs.",
    "cf.",
    "dr.",
    "prof.",
    "mr.",
    "mrs.",
    "ms.",
    "inc.",
    "ltd.",
    "vol.",
    "no.",
    "nos.",
    "pp.",
    "p.",
    "ca.",
    "approx.",
    "dept.",
    "univ.",
    "proc.",
    "intl.",
}

SENTENCE_END_PUNCT = (".", "!", "?")
CLOSING_TRAILERS = ('"', "'", ")", "]", "}")


@dataclass
class _TrackedToken:
    """Internal representation of a word token paired with one or more physical boxes."""

    text: str
    # List of (block_no, line_no, x0, y0, x1, y1)
    boxes: List[Tuple[int, int, float, float, float, float]] = field(default_factory=list)


def _clamp01(value: float) -> float:
    return max(0.0, min(1.0, value))


def _make_bbox(
    x0: float, y0: float, x1: float, y1: float, page_width: float, page_height: float
) -> BoundingBox:
    pw = max(page_width, 1.0)
    ph = max(page_height, 1.0)
    return BoundingBox(
        x0=round(x0, 2),
        y0=round(y0, 2),
        x1=round(x1, 2),
        y1=round(y1, 2),
        nx0=round(_clamp01(x0 / pw), 6),
        ny0=round(_clamp01(y0 / ph), 6),
        nx1=round(_clamp01(x1 / pw), 6),
        ny1=round(_clamp01(y1 / ph), 6),
    )


def _is_sentence_boundary(current_word: str, next_word: str | None) -> bool:
    """
    Determine whether `current_word` terminates a sentence in academic PDF text.
    """
    stripped = current_word.rstrip("".join(CLOSING_TRAILERS))
    if not stripped or not stripped.endswith(SENTENCE_END_PUNCT):
        return False

    lower = stripped.lower()
    if lower in ACADEMIC_ABBREVIATIONS:
        return False

    # Avoid splitting on single uppercase author initials (e.g. "A. Vaswani")
    if _RE_SINGLE_INITIAL.fullmatch(stripped):
        return False

    # Avoid splitting on multi-initial abbreviations like "U.S." or "Ph.D."
    if _RE_MULTI_INITIAL.fullmatch(stripped):
        return False

    if next_word is None:
        return True

    # If the next token starts with an uppercase letter, quote, bracket, or digit, treat as boundary
    next_clean = next_word.lstrip("".join(CLOSING_TRAILERS) + "([\"'")
    if not next_clean:
        return False

    return next_clean[0].isupper() or next_clean[0].isdigit()


class PDFSentenceExtractor:
    """
    Extracts sentences and exact physical bounding boxes from academic source PDFs
    using PyMuPDF (`fitz`). Preserves column reading order, rejoins hyphenated line
    breaks, and computes both union and tight per-line bounding boxes.
    """

    def __init__(
        self, min_words: int = 4, min_chars: int = 20, max_cache_entries: int = 64
    ) -> None:
        self.min_words = min_words
        self.min_chars = min_chars
        self._max_cache_entries = max_cache_entries
        self._cache: OrderedDict[Tuple[str, float], List[SentenceSpan]] = OrderedDict()

    def extract_sentences(self, pdf_path: str | Path) -> List[SentenceSpan]:
        path = Path(pdf_path).resolve()
        if not path.exists():
            raise FileNotFoundError(f"Reference PDF not found: {path}")

        cache_key = (str(path), path.stat().st_mtime)
        if cache_key in self._cache:
            self._cache.move_to_end(cache_key)
            return self._cache[cache_key]

        spans: List[SentenceSpan] = []
        sentence_id = 0

        with fitz.open(path) as doc:
            for page_index, page in enumerate(doc):
                page_number = page_index + 1
                page_width = float(page.rect.width)
                page_height = float(page.rect.height)

                # Extract word tuples: (x0, y0, x1, y1, word, block_no, line_no, word_no)
                # Using sort=False preserves PyMuPDF's native block segmentation for multi-column papers.
                raw_words = page.get_text("words", sort=False)
                if not raw_words:
                    continue

                blocks: Dict[int, list] = {}
                for w in raw_words:
                    block_no = int(w[5])
                    blocks.setdefault(block_no, []).append(w)

                for block_no in sorted(blocks.keys()):
                    block_words = sorted(blocks[block_no], key=lambda item: (item[6], item[7]))
                    tokens = self._merge_hyphenated_words(block_words)
                    block_sentences = self._segment_tokens_into_sentences(tokens)

                    for sent_tokens in block_sentences:
                        text = self._normalize_whitespace(
                            " ".join(tok.text for tok in sent_tokens)
                        )
                        if not self._is_valid_sentence(text, sent_tokens):
                            continue

                        line_bboxes, union_bbox = self._compute_bboxes(
                            sent_tokens, page_width, page_height
                        )
                        spans.append(
                            SentenceSpan(
                                sentence_id=sentence_id,
                                page_number=page_number,
                                page_width=page_width,
                                page_height=page_height,
                                text=text,
                                union_bbox=union_bbox,
                                line_bboxes=line_bboxes,
                            )
                        )
                        sentence_id += 1

        self._cache[cache_key] = spans
        self._cache.move_to_end(cache_key)
        while len(self._cache) > self._max_cache_entries:
            self._cache.popitem(last=False)
        return spans

    @staticmethod
    def _merge_hyphenated_words(block_words: list) -> List[_TrackedToken]:
        """
        Rejoins words split across line breaks with a trailing hyphen (e.g., 'atten-' + 'tion' -> 'attention')
        while keeping the physical bounding boxes on both lines attached to the merged token.
        """
        tokens: List[_TrackedToken] = []
        idx = 0
        total = len(block_words)

        while idx < total:
            x0, y0, x1, y1, word, block_no, line_no, _ = block_words[idx]
            word_str = str(word).strip()
            if not word_str:
                idx += 1
                continue

            # Check if this word is at the end of its line and ends with a hyphen
            if (
                idx + 1 < total
                and len(word_str) > 2
                and word_str.endswith("-")
                and not word_str.endswith("--")
                and block_words[idx + 1][6] > line_no  # Next word is on a subsequent line
                and str(block_words[idx + 1][4])[:1].islower()
            ):
                nx0, ny0, nx1, ny1, next_word, n_block, n_line, _ = block_words[idx + 1]
                merged_text = word_str[:-1] + str(next_word).strip()
                tokens.append(
                    _TrackedToken(
                        text=merged_text,
                        boxes=[
                            (int(block_no), int(line_no), float(x0), float(y0), float(x1), float(y1)),
                            (int(n_block), int(n_line), float(nx0), float(ny0), float(nx1), float(ny1)),
                        ],
                    )
                )
                idx += 2
            else:
                tokens.append(
                    _TrackedToken(
                        text=word_str,
                        boxes=[
                            (int(block_no), int(line_no), float(x0), float(y0), float(x1), float(y1))
                        ],
                    )
                )
                idx += 1

        return tokens

    @staticmethod
    def _segment_tokens_into_sentences(
        tokens: List[_TrackedToken],
    ) -> List[List[_TrackedToken]]:
        sentences: List[List[_TrackedToken]] = []
        current: List[_TrackedToken] = []

        for i, token in enumerate(tokens):
            current.append(token)
            next_text = tokens[i + 1].text if i + 1 < len(tokens) else None
            if _is_sentence_boundary(token.text, next_text):
                sentences.append(current)
                current = []

        if current:
            sentences.append(current)

        return sentences

    def _is_valid_sentence(self, text: str, tokens: List[_TrackedToken]) -> bool:
        if len(tokens) < self.min_words or len(text) < self.min_chars:
            return False
        # Require a reasonable proportion of alphabetic characters (filters pure equations/tables)
        alpha_count = sum(ch.isalpha() for ch in text)
        return alpha_count >= max(10, int(len(text) * 0.4))

    @staticmethod
    def _normalize_whitespace(text: str) -> str:
        return _RE_WHITESPACE.sub(" ", text).strip()

    @staticmethod
    def _compute_bboxes(
        tokens: List[_TrackedToken], page_width: float, page_height: float
    ) -> Tuple[List[BoundingBox], BoundingBox]:
        """
        Groups token boxes by (block_no, line_no) to produce tight per-line highlight boxes
        as well as an overall union bounding box for scrolling.
        """
        line_groups: Dict[Tuple[int, int], List[Tuple[float, float, float, float]]] = {}
        all_coords: List[Tuple[float, float, float, float]] = []

        for tok in tokens:
            for block_no, line_no, x0, y0, x1, y1 in tok.boxes:
                line_groups.setdefault((block_no, line_no), []).append((x0, y0, x1, y1))
                all_coords.append((x0, y0, x1, y1))

        line_bboxes: List[BoundingBox] = []
        for key in sorted(line_groups.keys()):
            coords = line_groups[key]
            lx0 = min(c[0] for c in coords)
            ly0 = min(c[1] for c in coords)
            lx1 = max(c[2] for c in coords)
            ly1 = max(c[3] for c in coords)
            line_bboxes.append(_make_bbox(lx0, ly0, lx1, ly1, page_width, page_height))

        ux0 = min(c[0] for c in all_coords)
        uy0 = min(c[1] for c in all_coords)
        ux1 = max(c[2] for c in all_coords)
        uy1 = max(c[3] for c in all_coords)
        union_bbox = _make_bbox(ux0, uy0, ux1, uy1, page_width, page_height)

        return line_bboxes, union_bbox

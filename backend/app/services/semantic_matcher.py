from __future__ import annotations

import hashlib
import re
import threading
from collections import OrderedDict
from pathlib import Path
from typing import List, Optional, Tuple

import numpy as np
from sentence_transformers import SentenceTransformer

from app.models.schemas import CandidateMatch, SentenceSpan

# Pre-compiled regexes for fast LaTeX sentence cleaning
_RE_COMMENT = re.compile(r"(?<!\\)%.*$", flags=re.MULTILINE)
_RE_CITE_REF = re.compile(
    r"\\(?:cite|citep|citet|citealp|citealt|citeauthor|citeyear|nocite|parencite|textcite|autocite|ref|eqref|autoref|cref|label)\*?(?:\[[^\]]*\])*\{[^}]*\}"
)
_RE_FORMAT = re.compile(
    r"\\(?:textbf|textit|emph|textrm|texttt|textsc|underline)\{([^{}]*)\}"
)
_RE_INLINE_MATH = re.compile(r"\$([^$]+)\$")
_RE_CONTROL_SEQ = re.compile(r"\\([a-zA-Z]+)")
_RE_BRACES = re.compile(r"[{}~]")
_RE_WHITESPACE = re.compile(r"\s+")


def clean_latex_sentence(latex_sentence: str) -> str:
    """
    Strip LaTeX citation/reference commands and unwrap text-formatting macros
    so the drafted sentence aligns cleanly with plain academic text in source PDFs.
    """
    text = _RE_COMMENT.sub("", latex_sentence)
    text = _RE_CITE_REF.sub("", text)

    for _ in range(3):
        next_text = _RE_FORMAT.sub(r"\1", text)
        if next_text == text:
            break
        text = next_text

    text = _RE_INLINE_MATH.sub(r"\1", text)
    text = _RE_CONTROL_SEQ.sub(r"\1", text)
    text = _RE_BRACES.sub(" ", text)
    text = _RE_WHITESPACE.sub(" ", text).strip()

    return text


class SemanticCitationMatcher:
    """
    Embeds extracted PDF sentences and user-drafted LaTeX sentences using
    HuggingFace SentenceTransformers (`all-MiniLM-L6-v2`) and ranks matches
    by cosine similarity. Uses a bounded in-memory LRU cache backed by
    persistent `.npy` disk caching so repeated verifications are near-instant.
    """

    def __init__(
        self,
        model_name: str = "all-MiniLM-L6-v2",
        cache_dir: Optional[str | Path] = None,
        max_memory_entries: int = 32,
    ) -> None:
        self.model_name = model_name
        self._model: SentenceTransformer | None = None
        self._model_lock = threading.Lock()
        self._max_memory_entries = max_memory_entries
        self._embedding_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self._cache_dir: Optional[Path] = (
            Path(cache_dir).resolve() if cache_dir else None
        )
        if self._cache_dir is not None:
            self._cache_dir.mkdir(parents=True, exist_ok=True)

    @property
    def model(self) -> SentenceTransformer:
        if self._model is None:
            with self._model_lock:
                if self._model is None:
                    self._model = SentenceTransformer(self.model_name)
        return self._model

    def warmup(self) -> None:
        """Preload model weights into memory (safe to run in a background thread)."""
        try:
            _ = self.model
        except Exception:
            pass

    @staticmethod
    def _fast_cache_key(pdf_path: Path, sentence_count: int) -> str:
        """
        Uses file metadata (resolved path, mtime_ns, size, sentence_count) instead of
        re-reading and SHA-256 hashing multi-megabyte PDFs on every verification.
        """
        st = pdf_path.stat()
        raw = f"{pdf_path}:{st.st_mtime_ns}:{st.st_size}:{sentence_count}"
        return hashlib.blake2b(raw.encode("utf-8"), digest_size=16).hexdigest()

    def _put_memory_cache(self, key: str, embeddings: np.ndarray) -> None:
        self._embedding_cache[key] = embeddings
        self._embedding_cache.move_to_end(key)
        while len(self._embedding_cache) > self._max_memory_entries:
            self._embedding_cache.popitem(last=False)

    def _get_or_compute_corpus_embeddings(
        self, pdf_path: Path, sentences: List[SentenceSpan]
    ) -> np.ndarray:
        cache_key = self._fast_cache_key(pdf_path, len(sentences))

        # 1. Fast L1 in-memory LRU cache
        if cache_key in self._embedding_cache:
            self._embedding_cache.move_to_end(cache_key)
            return self._embedding_cache[cache_key]

        # 2. Persistent L2 disk `.npy` cache (survives backend restarts)
        disk_file = (
            self._cache_dir / f"{cache_key}.npy"
            if self._cache_dir is not None
            else None
        )
        if disk_file is not None and disk_file.is_file():
            try:
                loaded = np.load(disk_file, allow_pickle=False)
                if loaded.ndim == 2 and loaded.shape[0] == len(sentences):
                    self._put_memory_cache(cache_key, loaded)
                    return loaded
            except Exception:
                pass

        # 3. Compute embeddings via SentenceTransformers
        texts = [span.text for span in sentences]
        embeddings = self.model.encode(
            texts,
            batch_size=64,
            convert_to_numpy=True,
            normalize_embeddings=True,
            show_progress_bar=False,
        ).astype(np.float32, copy=False)

        self._put_memory_cache(cache_key, embeddings)

        if disk_file is not None:
            try:
                np.save(disk_file, embeddings)
            except Exception:
                pass

        return embeddings

    def find_best_matches(
        self,
        draft_sentence: str,
        pdf_path: str | Path,
        sentences: List[SentenceSpan],
        top_k: int = 3,
    ) -> Tuple[str, List[CandidateMatch]]:
        """
        Compare `draft_sentence` against all `sentences` extracted from `pdf_path`.
        Returns `(cleaned_query, ranked_candidates)`.
        """
        if not sentences:
            raise ValueError("No extractable text sentences were found in the source PDF.")

        resolved_path = Path(pdf_path).resolve()
        cleaned_query = clean_latex_sentence(draft_sentence)
        if not cleaned_query:
            cleaned_query = draft_sentence.strip()

        corpus_embeddings = self._get_or_compute_corpus_embeddings(
            resolved_path, sentences
        )
        query_embedding = self.model.encode(
            cleaned_query,
            convert_to_numpy=True,
            normalize_embeddings=True,
            show_progress_bar=False,
        ).astype(np.float32, copy=False)

        # Since both corpus and query embeddings are L2-normalized, dot product == cosine similarity
        similarities: np.ndarray = np.dot(corpus_embeddings, query_embedding)

        n = len(sentences)
        k = min(max(1, top_k), n)
        if k < n:
            # O(N) partial selection instead of O(N log N) full sort
            part_indices = np.argpartition(similarities, -k)[-k:]
            top_indices = part_indices[np.argsort(similarities[part_indices])[::-1]]
        else:
            top_indices = np.argsort(similarities)[::-1]

        candidates: List[CandidateMatch] = []
        for rank_idx, sent_idx in enumerate(top_indices, start=1):
            span = sentences[int(sent_idx)]
            score = float(similarities[int(sent_idx)])
            candidates.append(
                CandidateMatch(
                    rank=rank_idx,
                    similarity_score=round(score, 4),
                    page_number=span.page_number,
                    page_width=span.page_width,
                    page_height=span.page_height,
                    matched_sentence=span.text,
                    union_bbox=span.union_bbox,
                    line_bboxes=span.line_bboxes,
                )
            )

        return cleaned_query, candidates

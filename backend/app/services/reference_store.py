from __future__ import annotations

import json
import re
from collections import OrderedDict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import fitz  # PyMuPDF

_RE_NON_ALNUM = re.compile(r"[^a-z0-9]+")

STOPWORDS = {
    "the",
    "and",
    "for",
    "with",
    "from",
    "that",
    "this",
    "into",
    "using",
    "based",
    "towards",
    "study",
    "analysis",
    "approach",
    "method",
    "methods",
    "deep",
    "learning",
    "model",
    "models",
    "pada",
    "untuk",
    "dengan",
    "dalam",
    "dari",
    "yang",
}


def _normalize_text(value: str) -> str:
    return _RE_NON_ALNUM.sub(" ", value.lower()).strip()


def _tokenize_significant(value: str) -> List[str]:
    return [
        tok
        for tok in _normalize_text(value).split()
        if len(tok) >= 4 and tok not in STOPWORDS
    ]


class ReferenceStore:
    """
    Manages uploaded reference PDFs and maps BibTeX citation keys (e.g., `vaswani2017`)
    to their corresponding PDF files on disk, including automatic matching via BibTeX
    metadata and PyMuPDF first-page header extraction.
    """

    def __init__(self, storage_dir: str | Path) -> None:
        self.storage_dir = Path(storage_dir).resolve()
        self.references_dir = self.storage_dir / "references"
        self.references_dir.mkdir(parents=True, exist_ok=True)
        # Secondary lookup directory: Next.js frontend .workspace_data/pdfs
        self.workspace_pdf_dir = (
            self.storage_dir.parent.parent / "frontend" / ".workspace_data" / "pdfs"
        ).resolve()
        self.registry_file = self.storage_dir / "citation_mappings.json"
        self._mappings: Dict[str, str] = self._load_registry()
        self._path_mappings: Dict[str, str] = {}
        self._pdf_header_cache: OrderedDict[Tuple[str, float], str] = OrderedDict()
        self._max_header_cache = 500

    def _load_registry(self) -> Dict[str, str]:
        if self.registry_file.exists():
            try:
                return json.loads(self.registry_file.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError):
                return {}
        return {}

    def _save_registry(self) -> None:
        self.registry_file.write_text(
            json.dumps(self._mappings, indent=2, sort_keys=True),
            encoding="utf-8",
        )

    def save_pdf(
        self, filename: str, content: bytes, citation_key: Optional[str] = None
    ) -> str:
        safe_name = Path(filename).name
        target = self.references_dir / safe_name
        target.write_bytes(content)

        if citation_key and citation_key.strip():
            self._mappings[citation_key.strip()] = safe_name
            self._save_registry()

        return safe_name

    def map_key_to_pdf(
        self,
        citation_key: str,
        pdf_filename: str,
        local_path: Optional[str] = None,
    ) -> None:
        key = citation_key.strip()
        if local_path:
            resolved = Path(local_path).expanduser().resolve()
            if resolved.is_file() and resolved.suffix.lower() == ".pdf":
                self._path_mappings[key] = str(resolved)
                self._mappings[key] = resolved.name
                self._save_registry()
                return

        safe_name = Path(pdf_filename).name
        if (
            not (self.references_dir / safe_name).exists()
            and not (self.workspace_pdf_dir / safe_name).exists()
        ):
            raise FileNotFoundError(f"PDF '{safe_name}' has not been uploaded.")
        self._mappings[key] = safe_name
        self._save_registry()

    def map_keys_batch(
        self, items: List[Tuple[str, str, Optional[str]]]
    ) -> int:
        """Maps many citation keys in one pass and writes the registry file once."""
        mapped = 0
        for citation_key, pdf_filename, local_path in items:
            key = citation_key.strip()
            if not key:
                continue
            if local_path:
                resolved = Path(local_path).expanduser().resolve()
                if resolved.is_file() and resolved.suffix.lower() == ".pdf":
                    self._path_mappings[key] = str(resolved)
                    self._mappings[key] = resolved.name
                    mapped += 1
                    continue

            safe_name = Path(pdf_filename).name
            if (self.references_dir / safe_name).exists() or (
                self.workspace_pdf_dir / safe_name
            ).exists():
                self._mappings[key] = safe_name
                mapped += 1

        if mapped > 0:
            self._save_registry()
        return mapped

    def rename_pdf(self, old_filename: str, new_filename: str) -> str:
        safe_old = Path(old_filename).name
        safe_new = Path(new_filename).name
        if not safe_new.lower().endswith(".pdf"):
            safe_new = f"{safe_new}.pdf"

        old_path = self.references_dir / safe_old
        new_path = self.references_dir / safe_new
        if not old_path.exists():
            raise FileNotFoundError(f"PDF '{safe_old}' not found.")
        if new_path.exists() and old_path != new_path:
            raise FileExistsError(f"PDF '{safe_new}' already exists.")

        old_path.rename(new_path)
        for key, val in list(self._mappings.items()):
            if val == safe_old:
                self._mappings[key] = safe_new
        self._save_registry()
        return safe_new

    def delete_pdf(self, filename: str) -> None:
        safe_name = Path(filename).name
        target = self.references_dir / safe_name
        if target.exists():
            target.unlink()
        for key, val in list(self._mappings.items()):
            if val == safe_name:
                del self._mappings[key]
        self._save_registry()

    def _extract_pdf_header_text(self, pdf_path: Path) -> str:
        """
        Extracts PDF metadata + first page text (~2500 chars) via PyMuPDF
        to identify paper title, authors, year, and DOI even when filename is generic.
        """
        cache_key = (str(pdf_path), pdf_path.stat().st_mtime)
        if cache_key in self._pdf_header_cache:
            self._pdf_header_cache.move_to_end(cache_key)
            return self._pdf_header_cache[cache_key]

        chunks: List[str] = [pdf_path.stem]
        try:
            with fitz.open(pdf_path) as doc:
                meta = doc.metadata or {}
                for field_name in ("title", "author", "subject", "keywords"):
                    val = meta.get(field_name)
                    if val:
                        chunks.append(str(val))
                for page_idx in range(min(2, len(doc))):
                    page_text = doc[page_idx].get_text("text")
                    if page_text:
                        chunks.append(page_text[:2500])
        except Exception:
            pass

        combined = "\n".join(chunks)
        self._pdf_header_cache[cache_key] = combined
        self._pdf_header_cache.move_to_end(cache_key)
        while len(self._pdf_header_cache) > self._max_header_cache:
            self._pdf_header_cache.popitem(last=False)
        return combined

    @staticmethod
    def _parse_bib_entries(bib_content: str) -> List[Dict[str, str]]:
        entries: List[Dict[str, str]] = []
        entry_regex = re.compile(
            r"@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n@\w+\s*\{|$)"
        )

        def get_field(body: str, name: str) -> str:
            m = re.search(
                rf"\b{name}\s*=\s*[\{{\"]([\s\S]*?)[\}}\"]\s*(?:,|\n|$)",
                body,
                re.IGNORECASE,
            )
            if not m:
                m_num = re.search(
                    rf"\b{name}\s*=\s*(\d{{4}})\b", body, re.IGNORECASE
                )
                return m_num.group(1).strip() if m_num else ""
            return re.sub(r"[{}]", "", m.group(1)).strip()

        for match in entry_regex.finditer(bib_content):
            entry_type = match.group(1).lower()
            if entry_type in {"comment", "preamble", "string"}:
                continue
            key = match.group(2).strip()
            body = match.group(3)
            entries.append(
                {
                    "key": key,
                    "title": get_field(body, "title"),
                    "author": get_field(body, "author"),
                    "year": get_field(body, "year"),
                    "doi": get_field(body, "doi"),
                    "file": get_field(body, "file"),
                }
            )
        return entries

    def _find_known_pdf(self, filename: str) -> Optional[Path]:
        safe_name = Path(filename).name
        for candidate_dir in (self.references_dir, self.workspace_pdf_dir):
            candidate = candidate_dir / safe_name
            if candidate.is_file():
                return candidate
        return None

    def auto_match_bibtex(
        self,
        bib_content: str,
        pdf_items: Optional[List[Tuple[str, Optional[str]]]] = None,
    ) -> Dict[str, str]:
        """
        Automatically matches uploaded or folder-linked PDFs against BibTeX entries using:
        1. Explicit BibTeX `file` field or exact key-to-filename stem match
        2. DOI match in filename or PDF first-page text
        3. Normalized title phrase match inside PDF first-page text / filename
        4. Weighted token overlap of title + first-author surname + publication year
        Returns `Dict[pdf_identifier, citation_key]` (keyed by both filename and local_path).
        """
        entries = self._parse_bib_entries(bib_content)
        if not entries:
            return {}

        # Build list of (display_name, resolved_path)
        targets: List[Tuple[str, Path]] = []
        seen_paths: set[str] = set()

        if pdf_items:
            for item_name, item_local_path in pdf_items:
                resolved: Optional[Path] = None
                if item_local_path:
                    p = Path(item_local_path).expanduser().resolve()
                    if p.is_file() and p.suffix.lower() == ".pdf":
                        resolved = p
                if resolved is None and item_name:
                    resolved = self._find_known_pdf(item_name)
                if resolved is not None:
                    key_str = str(resolved)
                    if key_str not in seen_paths:
                        seen_paths.add(key_str)
                        targets.append((item_name or resolved.name, resolved))
        else:
            for base_dir in (self.references_dir, self.workspace_pdf_dir):
                if not base_dir.is_dir():
                    continue
                for p in sorted(base_dir.glob("*.pdf")):
                    resolved = p.resolve()
                    key_str = str(resolved)
                    if key_str not in seen_paths:
                        seen_paths.add(key_str)
                        targets.append((p.name, resolved))

        if not targets:
            return {}

        # Precompute normalized/tokenized BibTeX metadata ONCE (avoids O(P * E) regex work)
        precomputed_entries = []
        for entry in entries:
            key = entry["key"]
            key_norm = _normalize_text(key)
            file_parts = (
                {
                    Path(seg).name.lower()
                    for seg in re.split(r"[:;]", entry["file"])
                    if seg.lower().endswith(".pdf")
                }
                if entry["file"]
                else set()
            )
            doi = entry["doi"].strip().lower()
            title_norm = _normalize_text(entry["title"])
            title_tokens = _tokenize_significant(entry["title"])
            first_author = entry["author"].split(" and ")[0].strip()
            if "," in first_author:
                surname = _normalize_text(first_author.split(",")[0])
            else:
                parts = _normalize_text(first_author).split()
                surname = parts[-1] if parts else ""
            year = entry["year"].strip()

            precomputed_entries.append(
                {
                    "key": key,
                    "key_lower": key.lower(),
                    "key_norm": key_norm,
                    "file_parts": file_parts,
                    "doi": doi,
                    "title_norm": title_norm,
                    "title_tokens": title_tokens,
                    "surname": surname,
                    "year": year,
                }
            )

        pdf_to_key: Dict[str, str] = {}

        for display_name, pdf_path in targets:
            pdf_name = Path(display_name).name
            pdf_name_lower = pdf_name.lower()
            pdf_path_name_lower = pdf_path.name.lower()
            pdf_path_stem_lower = pdf_path.stem.lower()
            stem_str = Path(display_name).stem
            stem_lower = stem_str.lower()
            stem_norm = _normalize_text(stem_str)
            stem_token_set = set(stem_norm.split())

            # Fast pass: check explicit BibTeX `file` field or exact key/title in filename
            # before opening the PDF with PyMuPDF!
            best_key: Optional[str] = None
            best_score = 0.0

            for pe in precomputed_entries:
                score = 0.0
                if pe["file_parts"] and (
                    pdf_name_lower in pe["file_parts"]
                    or pdf_path_name_lower in pe["file_parts"]
                ):
                    score = 1.0
                elif pe["key_norm"] and (
                    stem_norm == pe["key_norm"]
                    or stem_lower == pe["key_lower"]
                    or pdf_path_stem_lower == pe["key_lower"]
                ):
                    score = 0.98
                elif len(pe["title_norm"]) >= 18 and pe["title_norm"] in stem_norm:
                    score = 0.94

                if score > best_score:
                    best_score = score
                    best_key = pe["key"]
                    if best_score >= 0.98:
                        break

            # Only open PDF with PyMuPDF if fast filename matching didn't already hit >= 0.94
            if best_score < 0.94:
                header_raw = self._extract_pdf_header_text(pdf_path)
                header_norm = _normalize_text(header_raw)
                header_lower = header_raw.lower()
                header_token_set = set(header_norm.split())

                for pe in precomputed_entries:
                    key = pe["key"]
                    key_norm = pe["key_norm"]
                    score = 0.0

                    # 3. DOI match inside PDF header or filename
                    doi = pe["doi"]
                    if len(doi) >= 7 and doi in header_lower:
                        score = 0.96

                    # 4. Title phrase match inside PDF first page
                    title_norm = pe["title_norm"]
                    if score < 0.92 and len(title_norm) >= 18 and title_norm in header_norm:
                        score = 0.92

                    if score < 0.90:
                        title_tokens = pe["title_tokens"]
                        overlap_ratio = 0.0
                        fname_overlap = 0.0
                        if title_tokens:
                            t_len = len(title_tokens)
                            hits_header = sum(
                                1 for t in title_tokens if t in header_token_set
                            )
                            hits_stem = sum(
                                1 for t in title_tokens if t in stem_token_set
                            )
                            overlap_ratio = hits_header / t_len
                            fname_overlap = hits_stem / t_len

                        surname = pe["surname"]
                        year = pe["year"]
                        author_hit = bool(
                            surname
                            and len(surname) >= 3
                            and (surname in stem_norm or surname in header_norm)
                        )
                        year_hit = bool(
                            len(year) == 4
                            and (year in stem_norm or year in header_norm)
                        )

                        combined = max(overlap_ratio * 0.65, fname_overlap * 0.72)
                        if author_hit:
                            combined += 0.18
                        if year_hit:
                            combined += 0.10
                        if key_norm and len(key_norm) >= 5 and key_norm in stem_norm:
                            combined = max(combined, 0.85)

                        score = max(score, min(0.89, combined))

                    if score > best_score:
                        best_score = score
                        best_key = key

            if best_key and best_score >= 0.55:
                pdf_to_key[pdf_name] = best_key
                pdf_to_key[str(pdf_path)] = best_key
                self._path_mappings[best_key] = str(pdf_path)
                self._mappings[best_key] = pdf_path.name

        if pdf_to_key:
            self._save_registry()

        return pdf_to_key

    def resolve_pdf_path(
        self,
        citation_key: str,
        explicit_filename: Optional[str] = None,
        explicit_path: Optional[str] = None,
    ) -> Path:
        # 1. Direct local folder path if provided by frontend (zero-upload PDFs)
        if explicit_path:
            direct = Path(explicit_path).expanduser().resolve()
            if direct.is_file() and direct.suffix.lower() == ".pdf":
                return direct

        # 2. Explicit filename in either references_dir or workspace_pdf_dir
        if explicit_filename:
            found_explicit = self._find_known_pdf(explicit_filename)
            if found_explicit is not None:
                return found_explicit

        # 3. Cached full path mapping from auto-match or manual map
        mapped_full = self._path_mappings.get(citation_key)
        if mapped_full:
            full_p = Path(mapped_full)
            if full_p.is_file():
                return full_p

        # 4. Registry filename mapping
        mapped_name = self._mappings.get(citation_key)
        if mapped_name:
            found_mapped = self._find_known_pdf(mapped_name)
            if found_mapped is not None:
                return found_mapped

        # 5. Stem match across known PDF directories
        target_stem = citation_key.lower()
        for base_dir in (self.references_dir, self.workspace_pdf_dir):
            if not base_dir.is_dir():
                continue
            for pdf_file in base_dir.glob("*.pdf"):
                if (
                    pdf_file.stem.lower() == target_stem
                    or target_stem in pdf_file.stem.lower()
                ):
                    return pdf_file

        raise FileNotFoundError(
            f"Belum ada PDF referensi yang terhubung ke sitasi '{citation_key}'. "
            "Unggah PDF atau gunakan tombol 'Baca dari Folder' di tab Referensi PDF."
        )

    def list_pdfs(self) -> List[str]:
        names = {p.name for p in self.references_dir.glob("*.pdf")}
        if self.workspace_pdf_dir.is_dir():
            names.update(p.name for p in self.workspace_pdf_dir.glob("*.pdf"))
        return sorted(names)

    @property
    def mappings(self) -> Dict[str, str]:
        return dict(self._mappings)

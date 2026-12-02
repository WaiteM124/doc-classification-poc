"""Smart extraction router.

Dispatches document bytes to the appropriate extractor based on MIME type
and PDF text-layer presence. Fails closed on corrupt, encrypted, or
unreadable files with explicit reason codes.
"""

from __future__ import annotations

import io
import logging
from dataclasses import dataclass
from enum import StrEnum

logger = logging.getLogger(__name__)

SYNC_OCR_PAGE_CAP = 5


class ExtractionPath(StrEnum):
    NATIVE_PDF = "native_pdf"
    DOCX = "docx"
    OCR = "ocr"
    FAILED = "failed"


class FailReason(StrEnum):
    CORRUPT = "corrupt_or_unreadable"
    ENCRYPTED = "encrypted_or_empty_text"
    UNSUPPORTED_FORMAT = "unsupported_format"
    OCR_PAGE_LIMIT = "ocr_page_limit_exceeded"


@dataclass
class ExtractionResult:
    text: str
    path: ExtractionPath
    page_count: int | None = None
    fail_reason: FailReason | None = None
    truncated: bool = False

    @property
    def succeeded(self) -> bool:
        return self.path != ExtractionPath.FAILED


def _sniff_mime(filename: str, data: bytes) -> str:
    """Very lightweight MIME sniff from magic bytes + filename."""
    low = filename.lower()
    if low.endswith(".docx"):
        return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    if low.endswith(".pdf") or data[:4] == b"%PDF":
        return "application/pdf"
    if low.endswith((".png",)):
        return "image/png"
    if low.endswith((".jpg", ".jpeg")):
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:2] in (b"\xff\xd8",):
        return "image/jpeg"
    return "application/octet-stream"


def _extract_native_pdf(data: bytes) -> ExtractionResult:
    try:
        import fitz  # type: ignore[import-untyped]

        doc = fitz.open(stream=data, filetype="pdf")
        if doc.needs_pass:
            return ExtractionResult(
                text="",
                path=ExtractionPath.FAILED,
                fail_reason=FailReason.ENCRYPTED,
                page_count=None,
            )
        page_count = doc.page_count
        pages_text: list[str] = []
        for page in doc:
            pages_text.append(page.get_text())  # type: ignore[arg-type]
        full_text = "\n".join(pages_text).strip()
        if not full_text:
            # No text layer — route to OCR
            return ExtractionResult(
                text="",
                path=ExtractionPath.OCR,
                page_count=page_count,
            )
        return ExtractionResult(
            text=full_text,
            path=ExtractionPath.NATIVE_PDF,
            page_count=page_count,
        )
    except Exception as exc:
        logger.warning("native pdf extraction failed: %s", exc)
        return ExtractionResult(
            text="",
            path=ExtractionPath.FAILED,
            fail_reason=FailReason.CORRUPT,
        )


def _extract_docx(data: bytes) -> ExtractionResult:
    try:
        from docx import Document  # type: ignore[import-untyped]

        doc = Document(io.BytesIO(data))
        paragraphs = [p.text for p in doc.paragraphs if p.text.strip()]
        full_text = "\n".join(paragraphs)
        return ExtractionResult(text=full_text, path=ExtractionPath.DOCX)
    except Exception as exc:
        logger.warning("docx extraction failed: %s", exc)
        return ExtractionResult(
            text="",
            path=ExtractionPath.FAILED,
            fail_reason=FailReason.CORRUPT,
        )


def _extract_via_ocr(data: bytes, mime: str) -> ExtractionResult:
    """Route image bytes through the OCR adapter (offline mock by default)."""
    from backend.extraction.ocr_adapter import get_ocr_adapter

    adapter = get_ocr_adapter()
    return adapter.extract(data, mime)


def extract(filename: str, data: bytes) -> ExtractionResult:
    """Main entry point. Returns an ExtractionResult; never raises."""
    if not data:
        return ExtractionResult(
            text="",
            path=ExtractionPath.FAILED,
            fail_reason=FailReason.CORRUPT,
        )

    mime = _sniff_mime(filename, data)

    if mime == "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        return _extract_docx(data)

    if mime == "application/pdf":
        result = _extract_native_pdf(data)
        if result.path == ExtractionPath.OCR:
            # Has no text layer — cap pages and send to OCR
            if result.page_count and result.page_count > SYNC_OCR_PAGE_CAP:
                return ExtractionResult(
                    text="",
                    path=ExtractionPath.FAILED,
                    fail_reason=FailReason.OCR_PAGE_LIMIT,
                    page_count=result.page_count,
                )
            return _extract_via_ocr(data, "application/pdf")
        return result

    if mime in ("image/png", "image/jpeg"):
        return _extract_via_ocr(data, mime)

    return ExtractionResult(
        text="",
        path=ExtractionPath.FAILED,
        fail_reason=FailReason.UNSUPPORTED_FORMAT,
    )

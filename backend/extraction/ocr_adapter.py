"""OCR adapter interface with deterministic offline mock.

The interface is AWS Textract-compatible. Set OCR_PROVIDER=textract and
supply AWS credentials to use the live provider. By default the
deterministic offline mock is used (CI-safe, zero cost).
"""

from __future__ import annotations

import os
from abc import ABC, abstractmethod

from backend.extraction.router import ExtractionPath, ExtractionResult

# Deterministic synthetic text returned by the offline mock.
# Designed to exercise the classification pipeline without cloud calls.
_MOCK_TEXT = (
    "This document has been processed via optical character recognition. "
    "The content relates to standard business operations and correspondence. "
    "Reference number: OCR-MOCK-0001. Date: 2024-01-15. "
    "Authorised signatory: A. Smith. Department: Operations."
)


class OCRAdapter(ABC):
    @abstractmethod
    def extract(self, data: bytes, mime: str) -> ExtractionResult:
        """Extract text from image bytes. Never raises; fails closed on error."""
        ...


class OfflineMockOCRAdapter(OCRAdapter):
    """Deterministic offline OCR mock. Returns fixed synthetic text."""

    def extract(self, data: bytes, mime: str) -> ExtractionResult:
        return ExtractionResult(
            text=_MOCK_TEXT,
            path=ExtractionPath.OCR,
            page_count=1,
        )


class TextractOCRAdapter(OCRAdapter):
    """AWS Textract adapter. Requires AWS credentials in env."""

    def extract(self, data: bytes, mime: str) -> ExtractionResult:
        try:
            import boto3  # type: ignore[import-untyped]

            client = boto3.client("textract", region_name=os.environ.get("AWS_REGION", "eu-west-2"))
            response = client.detect_document_text(Document={"Bytes": data})
            blocks = response.get("Blocks", [])
            lines = [b["Text"] for b in blocks if b["BlockType"] == "LINE"]
            text = "\n".join(lines)
            return ExtractionResult(
                text=text,
                path=ExtractionPath.OCR,
                page_count=1,
            )
        except Exception:
            from backend.extraction.router import ExtractionPath as _EP
            from backend.extraction.router import FailReason as _FR

            return ExtractionResult(
                text="",
                path=_EP.FAILED,
                fail_reason=_FR.CORRUPT,
            )


def get_ocr_adapter() -> OCRAdapter:
    provider = os.environ.get("OCR_PROVIDER", "offline").lower()
    if provider == "textract":
        return TextractOCRAdapter()
    return OfflineMockOCRAdapter()

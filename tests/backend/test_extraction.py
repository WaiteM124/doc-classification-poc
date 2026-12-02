"""Tests for the extraction router."""

from __future__ import annotations

from backend.extraction.router import ExtractionPath, FailReason, extract


def test_extract_plain_text_as_unsupported() -> None:
    result = extract("file.xyz", b"hello world")
    assert result.path == ExtractionPath.FAILED
    assert result.fail_reason == FailReason.UNSUPPORTED_FORMAT


def test_extract_empty_bytes_fails_closed() -> None:
    result = extract("file.pdf", b"")
    assert result.path == ExtractionPath.FAILED
    assert result.fail_reason == FailReason.CORRUPT


def test_extract_corrupt_pdf_fails_closed() -> None:
    result = extract("corrupt.pdf", b"%PDF-GARBAGE\x00\xff\xfe")
    assert result.path == ExtractionPath.FAILED


def test_extract_docx_fails_on_garbage() -> None:
    result = extract("bad.docx", b"\x00\x01\x02\x03NOTADOCX")
    assert result.path == ExtractionPath.FAILED
    assert result.fail_reason == FailReason.CORRUPT


def test_extract_png_routes_to_ocr() -> None:
    # Minimal valid 1x1 white PNG
    import base64

    png_b64 = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhf"
        "DwAChwGA60e6kgAAAABJRU5ErkJggg=="
    )
    png_bytes = base64.b64decode(png_b64)
    result = extract("scan.png", png_bytes)
    assert result.path == ExtractionPath.OCR
    assert result.text  # offline mock returns text


def test_extract_pdf_with_text_layer(tmp_path) -> None:
    """Create a minimal native PDF and check it routes to native_pdf path."""
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.pdfgen import canvas as rl_canvas

        pdf_path = tmp_path / "test.pdf"
        c = rl_canvas.Canvas(str(pdf_path), pagesize=A4)
        c.drawString(100, 750, "Invoice Number: INV-12345")
        c.save()
        pdf_bytes = pdf_path.read_bytes()
        result = extract("test.pdf", pdf_bytes)
        # May be native_pdf or OCR depending on text layer detection
        assert result.path in (ExtractionPath.NATIVE_PDF, ExtractionPath.OCR)
        assert result.text
    except ImportError:
        import pytest

        pytest.skip("reportlab not installed")


def test_extract_docx(tmp_path) -> None:
    """Create a minimal DOCX and verify extraction."""
    try:
        from docx import Document

        doc_path = tmp_path / "test.docx"
        doc = Document()
        doc.add_paragraph("Contract between Party A and Party B dated 1 Jan 2024.")
        doc.save(str(doc_path))
        docx_bytes = doc_path.read_bytes()
        result = extract("test.docx", docx_bytes)
        assert result.path == ExtractionPath.DOCX
        assert "Contract" in result.text
    except ImportError:
        import pytest

        pytest.skip("python-docx not installed")

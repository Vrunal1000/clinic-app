"""Run the untrusted decoders only in a short-lived, credential-free subprocess."""

import sys
from io import BytesIO

SIGNATURES = {
    "application/pdf": (b"%PDF-", b"%%EOF"),
    "image/jpeg": (b"\xff\xd8\xff", b"\xff\xd9"),
    "image/png": (b"\x89PNG\r\n\x1a\n", b"IEND\xaeB`\x82"),
}


def content_type(data: bytes) -> str:
    for mime, (prefix, suffix) in SIGNATURES.items():
        if data.startswith(prefix) and data.rstrip().endswith(suffix):
            return mime
    raise ValueError("Invalid file signature")


def _require_static_pdf(data: bytes):
    from pypdf import PdfReader
    from pypdf.generic import IndirectObject

    reader = PdfReader(BytesIO(data), strict=True)
    if reader.is_encrypted or not 1 <= len(reader.pages) <= 10:
        raise ValueError("Expected up to ten unencrypted pages")

    # Inspect parsed objects, including compressed object streams and escaped names.
    # Originals will be downloadable, so rasterizing just the preview isn't enough.
    pending = [reader.root_object]
    seen = set()
    forbidden = {
        "/AA",
        "/JS",
        "/JavaScript",
        "/EmbeddedFiles",
        "/EF",
        "/AcroForm",
        "/RichMediaContent",
    }
    while pending:
        node = pending.pop()
        if isinstance(node, IndirectObject):
            if node in seen:
                continue
            seen.add(node)
            if len(seen) > 20000:
                raise ValueError("Too many PDF objects")
            node = node.get_object()
        if isinstance(node, dict):
            if forbidden.intersection(node) or node.get("/S") in {
                "/JavaScript",
                "/Launch",
                "/GoToR",
                "/GoToE",
                "/URI",
                "/SubmitForm",
                "/ImportData",
                "/Rendition",
                "/Movie",
                "/Sound",
            }:
                raise ValueError("Active PDF content")
            pending.extend(node.values())
        elif isinstance(node, list):
            pending.extend(node)


def preview(data: bytes) -> bytes:
    from app.services.ai.documents import _pages

    try:
        if content_type(data) == "application/pdf":
            _require_static_pdf(data)
        # Reuse the existing PDFium/Pillow pixel, page, text and nesting limits.
        # Validate every page, keeping only the first metadata-free JPEG. No AI calls.
        pages = _pages(data)
        _, first = next(pages)
        for _ in pages:
            pass
        return first
    except Exception:
        raise ValueError("Invalid certificate") from None


if __name__ == "__main__":
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (1536 * 1024**2,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
    try:
        sys.stdout.buffer.write(preview(sys.stdin.buffer.read()))
    except ValueError:
        sys.exit(2)

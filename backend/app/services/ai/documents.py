"""Render only bounded page images. Source bytes, EXIF and attachments stay local."""

import math
import re
from collections import Counter
from collections.abc import Iterator
from contextlib import closing
from io import BytesIO

import pypdfium2 as pdf
import pypdfium2.raw as pdfium
from PIL import Image, ImageOps

from app.schemas.tariff_import import ExtractedRow, VisionPage

from .provider import RegionalAI
from .rules import MAX_ROWS, ExtractionError, skipped

IMAGE_PREFIXES = (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")
MAX_PIXELS = 20_000_000
MAX_COMBINED = 100_000_000


def _pixels(width: int, height: int) -> int:
    if min(width, height) <= 0 or max(width, height) > 16000 or width * height > MAX_PIXELS:
        raise ExtractionError("PIXEL_LIMIT")
    return width * height


def _jpeg(image: Image.Image) -> bytes:
    image.thumbnail((2400, 2400))
    rgb = Image.new("RGB", image.size, "white")
    rgba = image.convert("RGBA")
    rgb.paste(rgba, mask=rgba.getchannel("A"))
    output = BytesIO()
    rgb.save(output, "JPEG", quality=93)
    return output.getvalue()


def _photo(data: bytes) -> bytes:
    with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as photo:
        _pixels(*photo.size)
        if getattr(photo, "n_frames", 1) != 1:
            raise ExtractionError("INVALID_FILE")
        photo.verify()
    with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as photo:
        return _jpeg(ImageOps.exif_transpose(photo))


def _pages(data: bytes) -> Iterator[tuple[str, bytes]]:
    if data.startswith(IMAGE_PREFIXES):
        yield "", _photo(data)
        return
    try:
        doc = pdf.PdfDocument(data)
    except pdf.PdfiumError as exc:
        if exc.err_code in (pdfium.FPDF_ERR_PASSWORD, pdfium.FPDF_ERR_SECURITY):
            raise ExtractionError("ENCRYPTED_FILE") from None
        raise
    with doc:
        if pdfium.FPDF_GetSecurityHandlerRevision(doc) != -1:
            raise ExtractionError("ENCRYPTED_FILE")
        if not 1 <= len(doc) <= 10:
            raise ExtractionError("PAGE_LIMIT")
        if doc.count_attachments() or doc.get_formtype() != pdfium.FORMTYPE_NONE:
            raise ExtractionError("UNSAFE_PDF")
        total = 0
        for index in range(len(doc)):
            with closing(doc[index]) as page:
                total += _pixels(*(math.ceil(side * 2) for side in page.get_size()))
                for obj in page.get_objects():
                    if obj.level >= 14:
                        raise ExtractionError("UNSAFE_PDF")
                    if isinstance(obj, pdf.PdfImage):
                        total += _pixels(*obj.get_px_size())
                if total > MAX_COMBINED:
                    raise ExtractionError("PIXEL_LIMIT", page=index + 1)
                with closing(page.get_textpage()) as local:
                    if local.count_chars() > 16000:
                        raise ExtractionError("PAGE_TEXT_LIMIT", page=index + 1)
                    text = local.get_text_bounded()
                with closing(page.render(scale=2, draw_annots=False)) as bitmap:
                    image = _jpeg(bitmap.to_pil())
            yield text, image


def _page_rows(page: VisionPage, text: str) -> Iterator[ExtractedRow]:
    # Reconcile the digital text layer independently. Keep unmatched lines visible even
    # if the provider claimed the page was complete. Scans always need visual review.
    remaining = Counter()
    for observed in page.rows:
        source = observed.source_text
        remaining.update(source.split())
        if not source.strip():
            raise ExtractionError("INCOMPLETE_PAGE")
        flags = ["verify_price"]
        price = observed.price_text.strip()
        if price and not re.search(r"(?<![\d.,])" + re.escape(price) + r"(?![\d.,])", source):
            price = ""
        if re.search(r"\d\s*(?:[-–—]|\bto\b)\s*\d|discount|%|सवलत|छूट", source, re.I):
            price = ""
        values = observed.model_dump()
        values["price_text"] = price
        for field in ("name_en", "name_hi", "name_mr", "code"):
            value = values[field].strip()
            if value and value not in source:
                flags.append("verify_source")
                value = ""
            values[field] = value
        yield ExtractedRow(
            **values,
            source_page=page.page,
            flags=list(dict.fromkeys(flags)),
            translated=[],
            transliteration_mr="",
            transliteration_hi="",
        )
    for line in page.skipped:
        remaining.update(line.split())
        if not line.strip():
            raise ExtractionError("INCOMPLETE_PAGE")
        yield skipped(line, page.page)
    for line in text.splitlines():
        words = Counter(line.split())
        if words - remaining:
            yield skipped(line, page.page)
        remaining -= words


def document(
    data: bytes, previews: list[bytes] | None = None
) -> tuple[list[ExtractedRow], RegionalAI]:
    rows = []
    client = None
    with closing(_pages(data)) as pages:
        for number, (text, image) in enumerate(pages, 1):
            if previews is not None:
                previews.append(image)
            client = client or RegionalAI()
            try:
                page = client.vision(number, text, image)
                for row in _page_rows(page, text):
                    if len(rows) >= MAX_ROWS:
                        raise ExtractionError("ROW_LIMIT")
                    rows.append(row)
            except ExtractionError as exc:
                exc.page = number
                raise
    if client is None:
        raise ExtractionError("INVALID_FILE")
    return rows, client

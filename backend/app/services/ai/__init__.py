"""Synchronous, all-or-error extraction for the isolated import worker."""

from PIL import Image
from pydantic import ValidationError

from app.schemas.tariff_import import ExtractedRow

from .documents import IMAGE_PREFIXES, document
from .provider import RegionalAI, pending_translations
from .rules import MAX_BYTES, ExtractionError, clinical_flags, flag_rows, parse_price
from .spreadsheet import ColumnMapping, spreadsheet

__all__ = ["ExtractedRow", "ExtractionError", "clinical_flags", "extract", "parse_price"]


def extract(
    content: bytes, mapping: ColumnMapping | None = None, *, previews: list[bytes] | None = None
) -> list[ExtractedRow]:
    if not content:
        raise ExtractionError("INVALID_FILE")
    if len(content) > MAX_BYTES:
        raise ExtractionError("FILE_TOO_LARGE")
    client = None
    try:
        if content.startswith((*IMAGE_PREFIXES, b"%PDF-")):
            rows, client = document(content, previews)
        else:
            rows = spreadsheet(content, mapping or {})
    except ExtractionError:
        raise
    except Image.DecompressionBombError:
        raise ExtractionError("PIXEL_LIMIT") from None
    except ValidationError:
        raise ExtractionError("INVALID_ROW") from None
    except Exception:
        # Parser exception messages can contain arbitrary private document text.
        raise ExtractionError("INVALID_FILE") from None
    if not rows:
        raise ExtractionError("NO_ROWS")
    pending = pending_translations(rows)
    if pending:
        (client or RegionalAI()).translate(rows, pending)
    flag_rows(rows)
    return rows

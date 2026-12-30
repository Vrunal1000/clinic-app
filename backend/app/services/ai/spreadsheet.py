"""Map headers on each sheet separately and keep cell-level evidence for review."""

import re
from collections.abc import Iterable

from openpyxl.utils import get_column_letter

from app.schemas.tariff_import import ExtractedRow

from .rules import MAX_ROWS, ExtractionError, skipped
from .workbooks import MAX_COLUMNS, MAX_HEIGHT, OLE, sheets

type ColumnMapping = dict[str, str] | dict[str, dict[str, dict[str, str]]]

_ALIASES = {
    "name_en": {
        "name",
        "service",
        "test",
        "english",
        "service name",
        "test name",
        "name english",
        "english name",
        "procedure",
        "procedure name",
        "description",
        "name en",
        "en",
    },
    "name_mr": {"marathi", "marathi name", "name marathi", "name mr", "मराठी", "mr"},
    "name_hi": {"hindi", "hindi name", "name hindi", "name hi", "हिंदी", "हिन्दी", "hi"},
    "category": {"category", "type", "service category", "वर्ग"},
    "code": {"code", "service code", "test code", "item code", "procedure code"},
    "price_text": {
        "price",
        "rate",
        "standard rate",
        "standard price",
        "standard rate inr",
        "price inr",
        "rate inr",
        "price text",
        "amount",
        "fees",
        "fee",
        "charges",
        "tariff",
        "inr",
        "दर",
        "किंमत",
        "शुल्क",
        "मूल्य",
    },
}
_CATEGORIES = {
    "consultation": {"consultation", "opd", "consult", "सल्ला", "परामर्श"},
    "procedure": {"procedure", "procedures", "surgery", "प्रक्रिया"},
    "investigation": {
        "investigation",
        "investigations",
        "lab",
        "laboratory",
        "test",
        "diagnostics",
        "radiology",
        "तपासणी",
        "जाँच",
    },
    "room": {"room", "bed", "ward", "room charges", "खोली", "कमरा"},
    "package": {"package", "packages", "पॅकेज", "पैकेज"},
}


def _normalize(label: str) -> str:
    return re.sub(r"[\s_()₹\-]+", " ", label.casefold()).strip()


def _columns(headers: list[str], mapping: dict[str, str]) -> dict[str, int]:
    labels = [_normalize(label) for label in headers]
    failure = ExtractionError("MAPPING_REQUIRED", headers)
    if set(mapping) - _ALIASES.keys():
        raise failure
    result = {}
    for field, aliases in _ALIASES.items():
        if field in mapping:
            indices = [i for i, label in enumerate(headers) if label == mapping[field]]
            if not indices:
                raise failure
        else:
            indices = [i for i, label in enumerate(labels) if label in aliases]
            if field == "price_text" and indices and not labels[indices[0]].startswith("standard "):
                if any(
                    i not in indices and re.search(r"\b(price|rate|fees?|charges?|amount)\b", s)
                    for i, s in enumerate(labels)
                ):
                    raise failure
        if len(indices) > 1:
            raise failure
        if indices:
            result[field] = indices[0]
    if (
        "price_text" not in result
        or not any(k.startswith("name_") for k in result)
        or len(set(result.values())) != len(result)
    ):
        raise failure
    return result


def _cells(raw: Iterable[object]) -> list[str]:
    cells = []
    for value in raw:
        if len(cells) >= MAX_COLUMNS:
            raise ExtractionError("WORKBOOK_LIMIT")
        if isinstance(value, float) and value.is_integer():
            value = int(value)
        text = "" if value is None else str(value)
        if "\0" in text or text.lstrip().startswith("="):
            raise ExtractionError("UNSAFE_WORKBOOK")
        cells.append(text)
    return cells


def spreadsheet(content: bytes, mapping: ColumnMapping) -> list[ExtractedRow]:
    rows = []
    csv_input = not content.startswith((b"PK\x03\x04", OLE))
    for sheet, records in sheets(content):
        columns = None
        for number, raw in enumerate(records, 1):
            if number > MAX_HEIGHT:
                raise ExtractionError("WORKBOOK_LIMIT")
            cells = _cells(raw)
            if not any(value.strip() for value in cells):
                continue
            if columns is None:
                if any(len(v) > 200 for v in cells):
                    raise ExtractionError("WORKBOOK_LIMIT")
                headers = [
                    v.strip() or f"Column {get_column_letter(i)}" for i, v in enumerate(cells, 1)
                ]
                # Give duplicate headers distinct labels for the mapping round-trip.
                headers = [
                    f"{v} [{get_column_letter(i)}]" if headers.count(v) > 1 else v
                    for i, v in enumerate(headers, 1)
                ]
                by_sheet = mapping.get("sheets")
                choice = by_sheet.get(sheet, {}) if isinstance(by_sheet, dict) else mapping
                try:
                    columns = _columns(headers, choice)
                except ExtractionError as exc:
                    exc.sheet = sheet
                    raise
                continue
            if len(rows) >= MAX_ROWS:
                raise ExtractionError("ROW_LIMIT")
            source = f"{sheet}!" + " | ".join(
                f"{get_column_letter(i)}{number}: {v}" for i, v in enumerate(cells, 1) if v
            )
            values = {k: cells[i].strip() for k, i in columns.items() if i < len(cells)}
            if not any(values.get(k) for k in ("name_en", "name_mr", "name_hi", "price_text")):
                rows.append(skipped(source))
                continue
            category = _normalize(values.get("category", ""))
            flags = []
            if (csv_input and len(cells) != len(headers)) or any(cells[len(headers) :]):
                # A CSV with unquoted thousands separators can otherwise turn 1,000 into 1.
                flags.append("misaligned_columns")
                values["price_text"] = ""
            rows.append(
                ExtractedRow(
                    source_text=source,
                    source_page=None,
                    code=values.get("code", ""),
                    category=next(
                        (k for k, labels in _CATEGORIES.items() if category in labels), None
                    ),
                    name_en=values.get("name_en", ""),
                    name_mr=values.get("name_mr", ""),
                    name_hi=values.get("name_hi", ""),
                    price_text=values.get("price_text", ""),
                    translated=[],
                    transliteration_mr="",
                    transliteration_hi="",
                    confidence=1,
                    flags=flags,
                )
            )
    return rows

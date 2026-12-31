"""Preflight before parsing. Never materialize an unbounded worksheet or use formula caches."""

import csv
import re
import struct
from collections.abc import Iterable, Iterator
from decimal import Decimal
from io import BytesIO, StringIO
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

import olefile
import openpyxl
from defusedxml import ElementTree
from openpyxl.utils import column_index_from_string
from python_calamine import CalamineWorkbook, SheetTypeEnum

from .rules import ExtractionError

OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
MAX_COLUMNS = 64
MAX_SHEETS = 32
MAX_HEIGHT = 5000  # Includes empty spacer rows and the header.
MAX_EXPANDED = 32 * 1024 * 1024
type Sheet = tuple[str, Iterable[Iterable[object]]]


def _preflight_xlsx(data: bytes) -> list[str]:
    with ZipFile(BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 512 or sum(e.file_size for e in entries) > MAX_EXPANDED:
            raise ExtractionError("WORKBOOK_LIMIT")
        seen = set()
        declared = []
        for entry in entries:
            path = entry.filename.casefold()
            if (
                path in seen
                or ".." in path.split("/")
                or "\\" in path
                or entry.flag_bits & 1
                or entry.compress_type not in {ZIP_STORED, ZIP_DEFLATED}
                or any(s in path for s in ("vba", "macrosheet", "externallink", "embeddings/"))
                or path.endswith(".bin")
            ):
                raise ExtractionError("UNSAFE_WORKBOOK")
            seen.add(path)
            if not path.endswith((".xml", ".rels")):
                continue
            with archive.open(entry) as source:
                for _, node in ElementTree.iterparse(source, forbid_dtd=True):
                    tag = node.tag.rsplit("}", 1)[-1]
                    if (
                        tag in {"f", "formula", "externalReference", "oleObject"}
                        or node.get("TargetMode", "").casefold() == "external"
                        or any(
                            term in node.get("ContentType", "").casefold()
                            for term in ("macroenabled", "macrosheet", "vbaproject")
                        )
                    ):
                        raise ExtractionError("UNSAFE_WORKBOOK")
                    if tag == "row" and int(node.get("r", "1")) > MAX_HEIGHT:
                        raise ExtractionError("WORKBOOK_LIMIT")
                    if path == "xl/workbook.xml" and tag == "sheet":
                        declared.append(node.attrib["name"])
                        if len(declared) > MAX_SHEETS:
                            raise ExtractionError("WORKBOOK_LIMIT")
                    if tag == "c" and (ref := node.get("r")):
                        col = re.match(r"[A-Za-z]+", ref)
                        if not col or column_index_from_string(col[0]) > MAX_COLUMNS:
                            raise ExtractionError("WORKBOOK_LIMIT")
                    node.clear()
        if "xl/workbook.xml" not in seen or "[content_types].xml" not in seen:
            raise ExtractionError("INVALID_FILE")
        return declared


def _sheet_values(sheet) -> Iterator[list[object]]:
    for row in sheet.iter_rows():
        values = []
        for cell in row:
            value = cell.value
            if isinstance(value, (int, float)) and "%" in (cell.number_format or ""):
                # Excel stores a percentage as a fraction, not a rupee amount.
                value = f"{Decimal(str(value)) * 100}%"
            values.append(value)
        yield values


def _xlsx(data: bytes) -> Iterator[Sheet]:
    declared = _preflight_xlsx(data)
    book = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False)
    try:
        if [sheet.title for sheet in book.worksheets] != declared:
            raise ExtractionError("INCOMPLETE_WORKBOOK")
        for sheet in book.worksheets:
            # The dimension declared by the producer can hide rows beyond it.
            sheet.reset_dimensions()
            yield sheet.title, _sheet_values(sheet)
    finally:
        book.close()


def _preflight_xls(data: bytes) -> None:
    with olefile.OleFileIO(BytesIO(data)) as container:
        for path in container.listdir(streams=True, storages=True):
            if any(
                part.casefold() in {"vba", "_vba_project_cur", "encryptedpackage", "encryptioninfo"}
                for part in path
            ):
                raise ExtractionError("UNSAFE_WORKBOOK")
        stream = container.openstream("Workbook" if container.exists("Workbook") else "Book")
        # BIFF records: FILEPASS, OBPROJ, FORMULA (including legacy), ARRAY,
        # SHRFMLA, and macro/VB module sheets. Never consume cached formula results.
        while header := stream.read(4):
            kind, length = struct.unpack("<HH", header)
            body = stream.read(length)
            if len(body) != length:
                raise ExtractionError("INVALID_FILE")
            if kind == 0 and length == 0:
                if stream.read().strip(b"\0"):
                    raise ExtractionError("INVALID_FILE")
                break
            if kind in {0x2F, 0xD3, 0x06, 0x206, 0x406, 0x221, 0x4BC} or (
                kind == 0x85 and body[5] != 0
            ):
                raise ExtractionError("UNSAFE_WORKBOOK")
            if kind == 0x200 and length >= 14:
                _, height, _, width = struct.unpack_from("<IIHH", body)
                if width > MAX_COLUMNS or height > MAX_HEIGHT:
                    raise ExtractionError("WORKBOOK_LIMIT")


def _xls(data: bytes) -> Iterator[Sheet]:
    _preflight_xls(data)
    with CalamineWorkbook.from_filelike(BytesIO(data)) as book:
        if len(book.sheet_names) > MAX_SHEETS:
            raise ExtractionError("WORKBOOK_LIMIT")
        for i, meta in enumerate(book.sheets_metadata):
            if meta.typ != SheetTypeEnum.WorkSheet:
                raise ExtractionError("UNSAFE_WORKBOOK")
            sheet = book.get_sheet_by_index(i, load_merged_cells=False)
            if sheet.end and (sheet.end[0] >= MAX_HEIGHT or sheet.end[1] >= MAX_COLUMNS):
                raise ExtractionError("WORKBOOK_LIMIT")
            yield sheet.name, sheet.to_python(skip_empty_area=False, preserve_errors=True)


def sheets(data: bytes) -> Iterator[Sheet]:
    if data.startswith(b"PK\x03\x04"):
        yield from _xlsx(data)
    elif data.startswith(OLE):
        yield from _xls(data)
    else:
        text = data.decode("utf-8-sig")
        if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text) or text.lstrip().startswith("<"):
            raise ExtractionError("INVALID_FILE")
        first = next((s for s in StringIO(text) if s.strip()), "")
        delimiter = max(",;\t", key=first.count)
        if delimiter not in first or len(first) > 4096:
            raise ExtractionError("INVALID_FILE")
        yield "CSV", csv.reader(StringIO(text, newline=""), delimiter=delimiter, strict=True)

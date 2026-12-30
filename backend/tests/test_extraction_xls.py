"""A synthetic BIFF8 stream in a minimal compound file; no legacy Excel writer needed."""

from struct import pack, pack_into

import pytest

from app.services.ai import ExtractionError, extract


def _record(kind, payload=b""):
    return pack("<HH", kind, len(payload)) + payload


def _bof(kind):
    return _record(0x809, pack("<HHHHII", 0x600, kind, 0x0DBB, 1997, 0x41, 6))


def _directory(name, kind, child, sector, size):
    entry = bytearray(128)
    encoded = (name + "\0").encode("utf-16-le")
    entry[: len(encoded)] = encoded
    pack_into("<HBBiii", entry, 64, len(encoded), kind, 1, -1, -1, child)
    pack_into("<iQ", entry, 116, sector, size)
    return entry


def _workbook(extra=b""):
    header = bytearray(512)
    header[:8] = bytes.fromhex("D0CF11E0A1B11AE1")
    pack_into("<5H", header, 24, 0x3E, 3, 0xFFFE, 9, 6)
    pack_into("<9i", header, 40, 0, 1, 1, 0, 4096, -2, 0, -2, 0)
    pack_into("<109i", header, 76, 0, *([-1] * 108))
    fat = pack("<128i", -3, -2, *range(3, 10), -2, *([-1] * 118))
    directory = _directory("Root Entry", 5, 1, -2, 0) + _directory("Workbook", 2, -1, 2, 4096)
    sheet = _bof(0x10) + _record(0x200, pack("<IIHHH", 0, 2, 0, 4, 0))
    for r, values in enumerate(
        [
            ("Name", "Marathi", "Hindi", "Price"),
            ("CBC", "चाचणी CBC", "जाँच CBC", "125.05"),
        ]
    ):
        for c, value in enumerate(values):
            label = pack("<HHHHB", r, c, 0, len(value), 1) + value.encode("utf-16-le")
            sheet += _record(0x204, label)
    sheet += _record(0xA)
    start = _bof(5) + _record(0x42, pack("<H", 1200)) + extra
    bounds = _record(0x85, pack("<IBBBB", len(start) + 19, 0, 0, 3, 0) + b"Lab")
    book = start + bounds + _record(0xA) + sheet
    return bytes(header + fat + directory.ljust(512, b"\0") + book.ljust(4096, b"\0"))


def test_legacy_workbook():
    (row,) = extract(_workbook())
    assert row.name_en == "CBC" and row.price_text == "125.05"
    assert "Lab!" in row.source_text


@pytest.mark.parametrize("record", [0x2F, 0xD3, 0x06])
def test_legacy_encryption_macro_and_formula_rejected(record):
    with pytest.raises(ExtractionError, match="UNSAFE_WORKBOOK"):
        extract(_workbook(_record(record)))

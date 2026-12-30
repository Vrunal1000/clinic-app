import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest
from openpyxl import Workbook
from pydantic import ValidationError

from app.schemas.tariff_import import ExtractedRow
from app.services.ai import ExtractionError, clinical_flags, extract, parse_price

SHARED = Path(__file__).resolve().parents[2] / "shared"
HEADERS = ["Code", "Category", "Name EN", "Name MR", "Name HI", "Standard Rate INR"]
VALUES = ["L01", "Lab", "CBC", "रक्त तपासणी CBC", "रक्त जाँच CBC", "३५०.००"]


def test_shared_schema():
    cases = json.loads((SHARED / "tariff-extraction.v1.fixtures.json").read_bytes())
    assert ExtractedRow.model_validate(cases["valid"]).model_dump(mode="json") == cases["valid"]
    for changes in cases["invalidOverrides"]:
        with pytest.raises(ValidationError):
            ExtractedRow.model_validate(cases["valid"] | changes)


@pytest.mark.parametrize(
    "text,expected",
    [
        ("₹१,२३,४५६.७", 12345670),
        ("INR 0", 0),
        ("Rs. 2,345/-", 234500),
        ("1,000,000.05", 100000005),
        ("10,00,00,000", 10000000000),
        ("100000000.01", None),
        ("0.000", None),
        ("12,34", None),
        ("12,345,67", None),
        ("1,2,345", None),
        ("1e5", None),
        ("10-50", None),
        ("5O", None),
        ("100 + GST", None),
        ("", None),
        ("20% off", None),
        ("-5", None),
    ],
)
def test_price(text, expected):
    assert parse_price(text) == expected


def test_protected_terms_and_qualifier_retention():
    assert not clinical_flags("CBC fasting", "उपाशीपोटी CBC", "खाली पेट CBC")
    assert clinical_flags("ECG", "ईसीजी", "ECG")
    assert clinical_flags("USG left", "USG उजवी", "USG बायाँ")
    assert clinical_flags("CT without contrast", "CT कॉन्ट्रास्टसह", "CT बिना कॉन्ट्रास्ट")
    assert clinical_flags("Room per day", "खोली", "कमरा")
    assert clinical_flags("Test", "CBC", "CBC")


def test_mapping_requires_specific_choice_and_preserves_raw_metadata():
    header = "Service,Marathi,Hindi,Rate A,Rate B"
    content = (header + "\nCBC,चाचणी CBC,जाँच CBC,100,२३४.५").encode()
    with pytest.raises(ExtractionError) as exc:
        extract(content)
    assert exc.value.code == "MAPPING_REQUIRED"
    assert exc.value.headers == header.split(",")
    (row,) = extract(content, {"price_text": "Rate B"})
    assert row.price_text == "२३४.५"
    assert "E2" in row.source_text and "100" in row.source_text
    assert row.source_page is None
    with pytest.raises(ExtractionError, match="MAPPING_REQUIRED"):
        extract(content, {"price_text": "nonexistent"})


def test_csv_preserves_unresolved_rows_and_flags_duplicates():
    lines = [
        ",".join(HEADERS),
        ",".join(VALUES),
        ",".join([*VALUES[:-1], "0"]),
        "Note about inclusions,,,,,",
        ",unknown,Scan,स्कॅन,स्कैन,100-200",
    ]
    rows = extract(("\ufeff" + "\n".join(lines)).encode())
    assert len(rows) == 4
    assert "duplicate_code" in rows[0].flags and "zero_price" in rows[1].flags
    assert "skipped" in rows[2].flags
    assert rows[3].category is None and "uncertain_price" in rows[3].flags
    assert rows[3].translated == []


def test_csv_cannot_truncate_unquoted_grouped_prices():
    data = ",".join(HEADERS + ["Notes"]) + "\n" + ",".join(VALUES[:-1] + ["1", "000", ""])
    (row,) = extract(data.encode())
    assert not row.price_text and "misaligned_columns" in row.flags


def test_sheet_specific_header_mapping():
    layout = HEADERS[:-1]
    book = xlsx(
        [layout + ["Rate A", "Rate B"], VALUES + ["11"]],
        [layout + ["Rate X", "Rate Y"], VALUES + ["22"]],
    )
    first = {"sheets": {"Rates0": {"price_text": "Rate B"}}}
    with pytest.raises(ExtractionError) as problem:
        extract(book, first)
    assert problem.value.sheet == "Rates1"
    first["sheets"]["Rates1"] = {"price_text": "Rate Y"}
    assert [row.price_text for row in extract(book, first)] == ["11", "22"]


def xlsx(*sheets):
    book = Workbook()
    book.remove(book.active)
    for index, rows in enumerate(sheets):
        sheet = book.create_sheet(f"Rates{index}")
        for row in rows:
            sheet.append(row)
    buf = BytesIO()
    book.save(buf)
    return buf.getvalue()


def test_all_sheets_and_cross_sheet_limit():
    data = [HEADERS, VALUES]
    rows = extract(xlsx(data, [HEADERS, [*VALUES[:-1], 3.5]]))
    assert [r.price_text for r in rows] == ["३५०.००", "3.5"]
    assert rows[0].category == "investigation"
    assert "Rates1" in rows[1].source_text and "F2" in rows[1].source_text
    assert len(extract(xlsx([HEADERS] + [VALUES] * 1000))) == 1000
    with pytest.raises(ExtractionError, match="ROW_LIMIT"):
        extract(xlsx([HEADERS] + [VALUES] * 500, [HEADERS] + [VALUES] * 501))


def test_rejects_formulas_macros_and_oversize():
    with pytest.raises(ExtractionError, match="UNSAFE"):
        extract(xlsx([HEADERS, [*VALUES[:-1], "=1+2"]]))
    buf = BytesIO(xlsx([HEADERS, VALUES]))
    with ZipFile(buf, "a") as archive:
        archive.writestr("xl/vbaProject.bin", "test")
    with pytest.raises(ExtractionError, match="UNSAFE"):
        extract(buf.getvalue())
    with pytest.raises(ExtractionError, match="FILE_TOO_LARGE"):
        extract(b"x" * (10 * 1024 * 1024 + 1))


@pytest.mark.parametrize(
    "data", [b"", b"PK\x03\x04bad", b"%PDF-bad", b"\x00abc", b"abc", b"<html>bad</html>"]
)
def test_rejects_invalid_content(data):
    with pytest.raises(ExtractionError):
        extract(data)


def test_source_only_duplicates_are_disambiguated_and_discount_never_inferred():
    data = "Name,Marathi,Hindi,Price,Price\nTest,चाचणी,जाँच,98,99".encode()
    with pytest.raises(ExtractionError, match="MAPPING_REQUIRED") as exc:
        extract(data)
    assert exc.value.headers[-2:] == ["Price [D]", "Price [E]"]
    (row,) = extract(data, {"price_text": "Price [E]"})
    assert row.price_text == "99"
    with pytest.raises(ExtractionError, match="MAPPING_REQUIRED"):
        extract("Name,Marathi,Hindi,Discount\nTest,चाचणी,जाँच,99".encode())


def test_malformed_csv_ambiguous_price_and_missing_name():
    data = "Name,Marathi,Hindi,Price\nTest,चाचणी,जाँच,1,000\n,,,50".encode()
    first, second = extract(data)
    assert first.price_text == "" and "misaligned_columns" in first.flags
    assert "missing_name" in second.flags


def test_untrusted_workbook_xml_and_expansion_limits(monkeypatch):
    from app.services.ai import workbooks

    data = xlsx([HEADERS, VALUES])
    buf = BytesIO(data)
    with ZipFile(buf, "a") as archive:
        archive.writestr("xl/test.xml", '<!DOCTYPE t [<!ENTITY n "data">]><t>&n;</t>')
    with pytest.raises(ExtractionError):
        extract(buf.getvalue())
    monkeypatch.setattr(workbooks, "MAX_EXPANDED", 1024)
    with pytest.raises(ExtractionError, match="WORKBOOK_LIMIT"):
        extract(data)


def test_local_names_cannot_be_copied_english_only():
    assert clinical_flags("CBC", "CBC", "CBC")


def test_percentage_cell_is_not_a_fractional_rupee_price():
    book = Workbook()
    sheet = book.active
    sheet.append(HEADERS)
    sheet.append([*VALUES[:-1], 0.5])
    sheet["F2"].number_format = "0%"
    buf = BytesIO()
    book.save(buf)
    (row,) = extract(buf.getvalue())
    assert "uncertain_price" in row.flags and parse_price(row.price_text) is None


def test_prevent_incomplete_workbook_if_a_declared_sheet_is_missing():
    data = xlsx([HEADERS, VALUES], [HEADERS, VALUES])
    buf = BytesIO()
    with ZipFile(BytesIO(data)) as src, ZipFile(buf, "w") as dst:
        for path in src.namelist():
            if path != "xl/worksheets/sheet2.xml":
                dst.writestr(path, src.read(path))
    with pytest.raises(ExtractionError):
        extract(buf.getvalue())

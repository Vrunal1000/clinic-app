import sys
from io import BytesIO
from unittest.mock import patch

import pypdfium2 as pdfium
import pytest
from pypdf import PdfReader

from app.services.patient_pdf import render_patient

CLINIC = {
    "name_en": "Care & Health",
    "address": "10 Market Road, Pune",
    "phone": "020-12345678",
    "registration_number": "REG-512",
}
LINE = {
    "description": "Consultation",
    "kind": "tariff",
    "quantity": 3,
    "unit_price_paise": 123456705,
    "emergency_reason": None,
}
BILL = {
    "clinic": CLINIC,
    "number": 42,
    "issued_at": "2026-12-31T20:15:00+00:00",
    "patient_name": "Sonal Desai",
    "patient_phone": "9991234567",
    "version": 17,
    "status": "finalized",
    "lines": [LINE],
    "total_paise": 370370115,
}
ESTIMATE = {
    **BILL,
    "status": "issued",
    "reason": "Additional care",
    "lines": [{**LINE, "kind": None}],
    "decision": None,
}
DECISION = {
    "name": "Raj Desai",
    "relation": "Father",
    "method": "signed_paper",
    "decided_at": "2027-01-01T00:00:00Z",
}


@pytest.fixture
def native_renderer():
    if sys.platform == "win32":
        try:
            __import__("weasyprint")
        except OSError as exc:
            if "cannot load library" not in str(exc):
                raise
            pytest.skip("Windows lacks Pango; run PDF tests in the Linux worker")


def compact(text):
    return "".join(text.split())


def document(kind, paper, source):
    data = render_patient(kind, paper, source)
    pdf = PdfReader(BytesIO(data))
    assert pdf.pages
    assert not pdf.outline and not pdf.attachments
    for private in (source["patient_name"], source["patient_phone"], DECISION["name"]):
        if private:
            assert private not in str(pdf.metadata)
    texts = []
    for index, page in enumerate(pdf.pages, 1):
        width = 210 if paper == "a4" else 80
        assert float(page.mediabox.width) == pytest.approx(width * 72 / 25.4, abs=0.1)
        if paper == "a4":
            assert float(page.mediabox.height) == pytest.approx(297 * 72 / 25.4, abs=0.1)
        text = page.extract_text()
        assert f"Page {index} of {len(pdf.pages)}" in text
        assert not page.images and not page.get("/Annots")
        texts.append(text)
    return data, texts


@pytest.mark.usefixtures("native_renderer")
@pytest.mark.parametrize("paper", ["a4", "thermal"])
def test_itemised_bill_and_emergency_reason(paper):
    additional = {**LINE, "kind": "additional", "description": "Dressing", "unit_price_paise": 5}
    emergency = {
        **LINE,
        "kind": "emergency",
        "description": "Oxygen",
        "unit_price_paise": 0,
        "emergency_reason": "Patient could not breathe",
    }
    source = {**BILL, "lines": [LINE, additional, emergency], "total_paise": 370370130}
    data, texts = document("bill", paper, source)
    assert len(texts) == 1
    for value in (
        *CLINIC.values(),
        "Itemised bill 42",
        "01 Jan 2027, 01:45 IST",
        BILL["patient_name"],
        BILL["patient_phone"],
        "Version 17",
        "Consultation",
        "₹12,34,567.05",
        "₹37,03,701.15",
        "Dressing",
        "Additional charge, consented estimate",
        "₹0.05",
        "₹0.15",
        "Oxygen",
        "Emergency: Patient could not breathe",
        "Total",
        "₹37,03,701.30",
    ):
        assert compact(value) in compact(texts[0])
    if paper == "thermal":
        height = float(PdfReader(BytesIO(data)).pages[0].mediabox.height)
        shorter = PdfReader(BytesIO(render_patient("bill", paper, BILL))).pages[0]
        assert float(shorter.mediabox.height) < height < 190 * 72 / 25.4


@pytest.mark.usefixtures("native_renderer")
@pytest.mark.parametrize("paper", ["a4", "thermal"])
def test_unsigned_estimate_has_original_consent_copy_and_signature_space(paper):
    from weasyprint import HTML

    # ToUnicode cannot round-trip every shaped cluster. Also verify the original
    # Devanagari copy passed to the real native renderer.
    with patch("weasyprint.HTML", wraps=HTML) as render:
        data, texts = document("estimate", paper, {**ESTIMATE, "patient_phone": ""})
    markup = render.call_args.kwargs["string"]
    assert (
        "हे अतिरिक्त शुल्क का आवश्यक आहे आणि त्याचा अंदाजे खर्च मला सांगण्यात आला आहे. मी सहमत आहे / नाही."
        in markup
    )
    assert (
        "मुझे बताया गया है कि यह अतिरिक्त शुल्क क्यों आवश्यक है और इसका अनुमानित खर्च कितना है। मैं सहमत हूँ / नहीं हूँ।"
        in markup
    )
    assert len(texts) == 1
    for value in (
        "Written estimate 42",
        "Reason: Additional care",
        "Estimated total",
        "₹37,03,701.15",
        "I have been told why these additional charges are needed and their estimated cost. "
        "I agree / do not agree.",
        "का आवश्यक आहे आणि त्याचा अंदाजे",
        "आहे / नाही.",
        "आवश्यक है",
        "हूँ / नहीं हूँ।",
        "Name and relationship",
        "Signature",
        "Date",
    ):
        assert compact(value) in compact(texts[0])
    fonts = PdfReader(BytesIO(data)).pages[0]["/Resources"]["/Font"]
    assert any("Devanagari" in font.get_object()["/BaseFont"] for font in fonts.values())


@pytest.mark.usefixtures("native_renderer")
@pytest.mark.parametrize("paper", ["a4", "thermal"])
@pytest.mark.parametrize(
    ("status", "method", "label"),
    [
        ("consented", "signed_paper", "Signed on paper"),
        ("declined", "signed_screen", "Signed on screen"),
    ],
)
def test_recorded_decision_replaces_unsigned_form(paper, status, method, label):
    source = {**ESTIMATE, "status": status, "decision": {**DECISION, "method": method}}
    _, texts = document("estimate", paper, source)
    text = compact("".join(texts))
    for value in (status.capitalize(), DECISION["name"], "Father", label, "01 Jan 2027, 05:30 IST"):
        assert compact(value) in text
    assert "Signature" not in text and "Iagree/donotagree" not in text


@pytest.mark.usefixtures("native_renderer")
@pytest.mark.parametrize("paper", ["a4", "thermal"])
def test_long_rows_and_large_amounts_stay_on_paper(paper):
    lines = [
        {
            **LINE,
            "kind": "emergency",
            "description": f"Item{i:03} " + "W" * 140,
            "emergency_reason": "Urgent care " * 10 + f"Reason{i:03}",
            "unit_price_paise": 9999999999,
            "quantity": 10000,
        }
        for i in range(24)
    ]
    source = {**BILL, "lines": lines, "total_paise": 2399999999760000}
    data, texts = document("bill", paper, source)
    assert len(texts) > 1
    text = compact("".join(texts))
    assert text.count("W") == 140 * len(lines)
    assert text.count("₹9,99,99,999.99") == len(lines)
    assert text.count("₹9,99,99,99,99,900") == len(lines)
    assert text.count("₹2,39,99,99,99,97,600") == 1
    for i in range(len(lines)):
        matches = [page for page in texts if f"Item{i:03}" in page]
        assert len(matches) == 1 and f"Reason{i:03}" in matches[0]
        if paper == "a4":
            assert "Qty" in matches[0] and "Amount" in matches[0]
    # Extraction alone includes off-page text. Check actual PDF glyph bounds, too.
    with pdfium.PdfDocument(data) as rendered:
        for page in rendered:
            chars = page.get_textpage()
            for i in range(chars.count_chars()):
                if chars.get_text_range(i, 1).strip():
                    x0, y0, x1, y1 = chars.get_charbox(i)
                    assert 1 < x0 <= x1 < page.get_width() - 1
                    assert 1 < y0 <= y1 < page.get_height() - 1


@pytest.mark.usefixtures("native_renderer")
@pytest.mark.parametrize("paper", ["a4", "thermal"])
def test_maximum_emergency_notes_stay_with_their_charges_without_wasting_paper(paper):
    lines = [
        {
            **LINE,
            "kind": "emergency",
            "description": "W" * 200,
            "emergency_reason": "W" * 1000,
        }
    ] * 3
    source = {**BILL, "lines": lines, "total_paise": BILL["total_paise"] * len(lines)}
    data, texts = document("bill", paper, source)
    for text in texts:
        assert text.count("W") == 1200 * compact(text).count("₹37,03,701.15")
    assert "".join(texts).count("W") == 3600
    if paper == "thermal":
        # The last line of each receipt segment should sit close to its footer.
        with pdfium.PdfDocument(data) as rendered:
            for page in rendered:
                text = page.get_textpage().get_text_bounded(bottom=28, top=56)
                assert text.strip()


@pytest.mark.usefixtures("native_renderer")
def test_markup_prints_literally_and_only_data_urls_are_fetched(monkeypatch):
    from weasyprint.urls import URLFetcher

    fetch = URLFetcher.fetch

    def check_fetch(self, url, *args, **kwargs):
        assert url.startswith("data:font/woff2;base64,")
        return fetch(self, url, *args, **kwargs)

    monkeypatch.setattr(URLFetcher, "fetch", check_fetch)
    source = {
        **BILL,
        "patient_name": "<b>Private</b>",
        "lines": [{**LINE, "description": '<img src="https://example.org/">'}],
    }
    _, texts = document("bill", "a4", source)
    assert "<b>Private</b>" in texts[0]
    assert '<imgsrc="https://example.org/">' in compact(texts[0])


@pytest.mark.parametrize(
    ("kind", "paper", "source"),
    [
        ("poster_rates", "a4", BILL),
        ("bill", "a3", BILL),
        ("bill", "thermal", {**BILL, "status": "cancelled"}),
        ("bill", "a4", {**BILL, "status": "draft"}),
        ("bill", "a4", {**BILL, "number": None}),
        ("bill", "a4", {**BILL, "lines": [], "total_paise": 0}),
        ("bill", "a4", {**BILL, "total_paise": 370370116}),
        ("bill", "a4", {**BILL, "total_paise": 370370115.0}),
        ("bill", "a4", {**BILL, "lines": [{**LINE, "quantity": 3.0}]}),
        ("bill", "a4", {**BILL, "lines": [{**LINE, "unit_price_paise": 123456705.0}]}),
        ("bill", "a4", {**BILL, "lines": [{**LINE, "kind": "emergency"}]}),
        ("bill", "a4", {**BILL, "lines": [{**LINE, "kind": "emergency", "emergency_reason": " "}]}),
        ("estimate", "a4", {**ESTIMATE, "status": "draft"}),
        ("estimate", "a4", {**ESTIMATE, "decision": DECISION}),
        ("estimate", "thermal", {**ESTIMATE, "status": "declined"}),
        ("estimate", "a4", {**ESTIMATE, "status": "consented"}),
        ("estimate", "a4", {**ESTIMATE, "total_paise": 0}),
    ],
)
def test_ineligible_or_inconsistent_snapshot_is_refused(kind, paper, source):
    with pytest.raises(ValueError) as error:
        render_patient(kind, paper, source)
    assert source["patient_name"] not in str(error.value)

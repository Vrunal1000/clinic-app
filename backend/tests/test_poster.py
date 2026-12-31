import json
import sys
from datetime import UTC, datetime
from html import unescape
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

import pytest
import qrcode
from pypdf import PdfReader

from app.services import poster as renderer
from app.services.poster import render_poster

CLINIC = {
    "name_en": "Care & Health",
    "name_mr": "आरोग्य केंद्र",
    "name_hi": "स्वास्थ्य केंद्र",
    "address": "10 Market Road, Pune",
    "phone": "020-12345678",
}
RATE = {
    "code": "CBC",
    "category": "investigation",
    "name_en": "Blood count",
    "name_mr": "रक्त तपासणी",
    "name_hi": "खून की जांच",
    "standard_rate_paise": 123456705,
}
PUBLISHED = datetime(2026, 12, 31, 20, 15, tzinfo=UTC)
URL = "https://care.example.in/en?view=rates&lang=en"


@pytest.fixture(scope="module", autouse=True)
def native_renderer():
    if sys.platform == "win32":
        try:
            __import__("weasyprint")
        except OSError as exc:
            if "cannot load library" not in str(exc):
                raise
            pytest.skip("Windows lacks Pango; run poster tests in the Linux worker")


def poster(rates, clinic=CLINIC):
    pdf = render_poster(clinic, rates, 17, PUBLISHED, URL)
    return PdfReader(BytesIO(pdf))


def test_hidden_site_has_no_dead_qr():
    pdf = PdfReader(BytesIO(render_poster(CLINIC, [RATE], 17, PUBLISHED, None)))
    assert len(pdf.pages[0].images) == 0
    assert "Scan for rates" not in pdf.pages[0].extract_text()


def test_poster_prints_public_fields_exact_inr_and_verified_qr():
    pdf = poster(
        [
            {**RATE, "min_rate_paise": 9977, "max_rate_paise": 999999999},
            {**RATE, "code": "FREE", "standard_rate_paise": 0},
            {**RATE, "code": "TEST", "standard_rate_paise": 1050},
        ]
    )
    assert len(pdf.pages) == 1
    page = pdf.pages[0]
    text = page.extract_text()
    # PDF extraction can insert spaces between shaped Devanagari glyph clusters.
    compact = "".join(text.split())
    for value in (*CLINIC.values(), "Blood count", "रक्त तपासणी", "खून की जांच", "CBC"):
        assert "".join(value.split()) in compact
    fonts = page["/Resources"]["/Font"].values()
    families = [str(font.get_object()["/BaseFont"]) for font in fonts]
    for family in ("TariffLatin", "TariffDevanagari"):
        assert any(family in name for name in families)
    assert "₹12,34,567.05" in compact
    assert "₹0" in compact and "₹10.50" in compact
    assert "99.77" not in compact and "99,99,999.99" not in compact
    assert len(page.images) == 1
    qr = page.images[0].image.convert("1")
    assert qr == qrcode.make(URL).get_image().convert("1")


def test_a4_pages_repeat_identity_version_ist_and_headings_without_losing_rows():
    rates = [
        {
            **RATE,
            "code": f"S{i:03}",
            "name_en": f"Service {i:03}",
            "name_mr": "रक्त तपासणी उपाशीपोटी " * 4,
            "name_hi": "खाली पेट खून की जांच " * 4,
            "standard_rate_paise": 10000 + i,
        }
        for i in range(60)
    ]
    pages = poster(rates).pages
    assert len(pages) > 1
    texts = []
    for i, page in enumerate(pages, 1):
        assert float(page.mediabox.width) == pytest.approx(210 * 72 / 25.4, abs=0.1)
        assert float(page.mediabox.height) == pytest.approx(297 * 72 / 25.4, abs=0.1)
        text = page.extract_text()
        for label in (
            "Care & Health",
            "Version 17",
            "01 Jan 2027",
            "01:45 IST",
            "English",
            "मराठी",
            "हिन्दी",
            "INR",
            f"Page {i} of {len(pages)}",
        ):
            assert label in text
        assert "Service" in text
        texts.append(text)
    for i, rate in enumerate(rates):
        matches = [text for text in texts if rate["code"] in text]
        assert len(matches) == 1
        assert matches[0].count(rate["name_en"]) == 1
        assert ("₹100" if i == 0 else f"₹100.{i:02}") in "".join(matches[0].split())


def test_html_in_clinic_and_rates_is_printed_literally(monkeypatch):
    def unexpected_network(*args, **kwargs):
        pytest.fail("Rendering must not contact a remote host")

    monkeypatch.setattr("socket.getaddrinfo", unexpected_network)
    clinic = {**CLINIC, "name_en": "<b>Care</b>", "address": '<img src="https://example.org/">'}
    pdf = poster([{**RATE, "name_en": "<i>Test</i>"}], clinic)
    page = pdf.pages[0]
    text = page.extract_text()
    assert "<b>Care</b>" in text and "<i>Test</i>" in text and "<img" in text
    assert "1 service ·" in text
    assert len(page.images) == 1


PRIVATE_CLINIC = {**CLINIC, "slug": "care", "is_published": False}
PAPER_MM = {"a4": (210, 297), "a3": (297, 420)}


def document(kind, paper, clinic=PRIVATE_CLINIC, url=None, **content):
    data = renderer.render_document(kind, paper, {"clinic": clinic, **content}, url)
    pdf = PdfReader(BytesIO(data))
    assert pdf.pages
    width, height = PAPER_MM[paper]
    for page in pdf.pages:
        assert float(page.mediabox.width) == pytest.approx(width * 72 / 25.4, abs=0.1)
        assert float(page.mediabox.height) == pytest.approx(height * 72 / 25.4, abs=0.1)
        embedded = []
        for ref in page["/Resources"]["/Font"].values():
            font = ref.get_object()
            desc = font["/DescendantFonts"][0].get_object()["/FontDescriptor"]
            if "/FontFile2" in desc or "/FontFile3" in desc:
                embedded.append(str(font["/BaseFont"]))
        for family in ("TariffLatin", "TariffDevanagari"):
            assert any(family in name for name in embedded)
    return pdf


@pytest.mark.parametrize("paper", PAPER_MM)
@pytest.mark.parametrize("live", [True, False])
def test_rate_document_uses_published_snapshot_and_only_links_live_clinic(paper, live):
    pdf = document(
        "poster_rates",
        paper,
        clinic={**PRIVATE_CLINIC, "is_published": live},
        url=URL,
        version=27,
        published_at=PUBLISHED.isoformat(),
        rates=[RATE, {**RATE, "code": "OLD", "is_active": False}],
    )
    page = pdf.pages[0]
    text = page.extract_text()
    assert "Version 27" in text and "01 Jan 2027, 01:45 IST" in text
    assert "CBC" in text and "OLD" not in text
    for value in ("Blood count", "रक्त तपासणी", "खून की जांच", "₹12,34,567.05"):
        assert "".join(value.split()) in "".join(text.split())
    assert len(page.images) == int(live)
    if live:
        assert page.images[0].image.convert("1") == qrcode.make(URL).get_image().convert("1")


@pytest.mark.parametrize("paper", PAPER_MM)
def test_doctor_document_repeats_headings_and_preserves_roster_order(paper):
    doctors = [
        {
            "full_name": f"Dr <b>Patil</b> {i:03}",
            "qualifications": "MBBS, MD",
            "specialization": "Cardiology",
            "council_name": "Medical Council",
            "council_reg_number": f"REG{i:03}",
        }
        for i in reversed(range(60))
    ]
    pdf = document("poster_doctors", paper, doctors=doctors)
    assert len(pdf.pages) > 1
    texts = [page.extract_text() for page in pdf.pages]
    for text in texts:
        assert "Care & Health" in text and "Registration" in text and "Qualifications" in text
        assert "REG" in text
    roster = "".join("".join(texts).split())
    previous = -1
    for doctor in doctors:
        reg = doctor["council_reg_number"]
        assert roster.count(reg) == 1
        assert roster.index(reg) > previous
        previous = roster.index(reg)
        row_page = next(text for text in texts if reg in text)
        for value in doctor.values():
            assert "".join(value.split()) in "".join(row_page.split())


@pytest.mark.parametrize("paper", PAPER_MM)
def test_rights_document_marks_every_page_as_draft_and_prints_all_languages(paper):
    from weasyprint import HTML

    # A single ToUnicode entry per glyph cannot round-trip all shaped Devanagari
    # clusters. Check the full translations going into the real renderer, too.
    path = Path(__file__).parents[1] / "app/templates/pdf/patient_rights.json"
    rights = json.loads(path.read_text(encoding="utf-8"))
    assert len(rights) == 11
    with patch("weasyprint.HTML", wraps=HTML) as render:
        pdf = document("poster_rights", paper)
    markup = unescape(render.call_args.kwargs["string"])
    assert "डिस्चार्ज कार्ड मिळणे." in markup and "डिस्चार्ज कार्ड पाना।" in markup
    assert len(pdf.pages) > 1
    texts = [page.extract_text() for page in pdf.pages]
    for text in texts:
        for label in ("Care & Health", "Patient rights", "DRAFT", "English", "मराठी", "हिन्दी"):
            assert label in text
        assert "awaiting review" in text
    compact = "".join("".join(texts).split())
    for right in rights:
        for language in ("en", "mr", "hi"):
            assert markup.count(right[language]) == 1
        assert compact.count("".join(right["en"].split())) == 1
    for phrase in ("आजाराचे स्वरूप", "जाँच या प्रक्रिया", "तपासण्या आणि औषधे", "दूसरी राय"):
        assert compact.count("".join(phrase.split())) == 1


@pytest.mark.parametrize(
    ("kind", "paper"),
    [("tariff_a4.html", "a4"), ("poster_rights", "letter"), ("poster_doctors", "a4; margin: 0")],
)
def test_document_rejects_unknown_template_or_paper(kind, paper):
    with pytest.raises(ValueError):
        renderer.render_document(kind, paper, {}, None)

import sys
from datetime import UTC, datetime
from io import BytesIO

import pytest
import qrcode
from pypdf import PdfReader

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

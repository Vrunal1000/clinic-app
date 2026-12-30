"""Offline A4 rendering for a single published tariff snapshot."""

from base64 import b64encode
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path

import qrcode
from jinja2 import Environment, FileSystemLoader, StrictUndefined

_IST = timezone(timedelta(hours=5, minutes=30), "IST")
_PDF = Path(__file__).resolve().parents[1] / "templates" / "pdf"
_TEMPLATES = Environment(loader=FileSystemLoader(_PDF), autoescape=True, undefined=StrictUndefined)


def _font(subset: str) -> str:
    directory = _PDF / "fonts"
    if not directory.is_dir():
        # Source checkout: reuse the exact Fontsource assets copied into the worker image.
        directory = (
            _PDF.parents[3]
            / "frontend/node_modules/@fontsource-variable/noto-sans-devanagari/files"
        )
    path = directory / f"noto-sans-devanagari-{subset}-wght-normal.woff2"
    return b64encode(path.read_bytes()).decode("ascii")


def _inr(paise: int) -> str:
    """Match the storefront's en-IN grouping without rounding through floats."""
    rupees, fraction = divmod(paise, 100)
    digits = str(rupees)
    groups = [digits[-3:]]
    digits = digits[:-3]
    while digits:
        groups.append(digits[-2:])
        digits = digits[:-2]
    return "₹" + ",".join(reversed(groups)) + (f".{fraction:02}" if fraction else "")


def render_poster(
    clinic: dict, rates: list[dict], version: int, published_at: datetime, url: str | None
) -> bytes:
    """Render active rows in caller order. The caller supplies the verified clinic URL."""
    # Only the rendering worker needs native Pango libraries.
    from weasyprint import HTML
    from weasyprint.urls import URLFetcher

    qr = BytesIO()
    if url:
        qrcode.make(url).save(qr, format="PNG")
    document = _TEMPLATES.get_template("tariff_a4.html").render(
        clinic=clinic,
        rates=rates,
        version=version,
        published=published_at.astimezone(_IST).strftime("%d %b %Y, %H:%M IST"),
        price=_inr,
        latin=_font("latin"),
        devanagari=_font("devanagari"),
        qr=b64encode(qr.getvalue()).decode("ascii"),
    )
    fetcher = URLFetcher(allowed_protocols={"data"}, fail_on_errors=True)
    return HTML(string=document, url_fetcher=fetcher).write_pdf()

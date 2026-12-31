"""Offline printing from worker-provided clinic snapshots."""

import json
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
    return _render_rates("a4", clinic, rates, version, published_at, url)


def render_document(kind: str, paper: str, source: dict, url: str | None) -> bytes:
    """Render a private poster from the current, ordered snapshot supplied by the worker."""
    if paper not in ("a3", "a4"):
        raise ValueError("Unsupported poster size")
    match kind:
        case "poster_rates":
            clinic = source["clinic"]
            return _render_rates(
                paper,
                clinic,
                [rate for rate in source["rates"] if rate.get("is_active", True)],
                source["version"],
                datetime.fromisoformat(source["published_at"]),
                url if clinic["is_published"] else None,
            )
        case "poster_doctors":
            doctors = [row for row in source["doctors"] if row.get("is_active", True)]
            return _render("doctors.html", paper, source["clinic"], doctors=doctors)
        case "poster_rights":
            # Exact copy of PATIENT_RIGHTS in src/features/charter/content.ts.
            rights = json.loads((_PDF / "patient_rights.json").read_text(encoding="utf-8"))
            return _render("rights.html", paper, source["clinic"], rights=rights)
        case _:
            raise ValueError("Unsupported poster kind")


def _render_rates(paper, clinic, rates, version, published_at, url) -> bytes:
    return _render(
        "rates.html",
        paper,
        clinic,
        url=url,
        rates=rates,
        version=version,
        published=published_at.astimezone(_IST).strftime("%d %b %Y, %H:%M IST"),
        price=_inr,
    )


def _render(template: str, paper: str, clinic: dict, url: str | None = None, **content) -> bytes:
    # Only the rendering worker needs native Pango libraries.
    from weasyprint import HTML
    from weasyprint.urls import URLFetcher

    qr = BytesIO()
    if url:
        qrcode.make(url).save(qr, format="PNG")
    document = _TEMPLATES.get_template(template).render(
        paper=paper,
        clinic=clinic,
        latin=_font("latin"),
        devanagari=_font("devanagari"),
        qr=b64encode(qr.getvalue()).decode("ascii"),
        **content,
    )
    fetcher = URLFetcher(allowed_protocols={"data"}, fail_on_errors=True)
    return HTML(string=document, url_fetcher=fetcher).write_pdf()

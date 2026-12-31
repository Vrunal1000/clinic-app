"""Private, offline printing from clinic.patient_source snapshots only."""

from datetime import datetime
from math import ceil

from app.services.poster import _IST, _TEMPLATES, _font, _inr

_METHODS = {"signed_paper": "Signed on paper", "signed_screen": "Signed on screen"}
_THERMAL_FOOTER_MM = 10


def _date(value: str) -> str:
    try:
        date = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        raise ValueError("Invalid document timestamp") from None
    if date.tzinfo is None:
        raise ValueError("Missing document time zone")
    return date.astimezone(_IST).strftime("%d %b %Y, %H:%M IST")


def _required(value: str) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _decision(source: dict) -> dict | None:
    decision = source.get("decision")
    if source.get("status") == "issued" and decision is None:
        return None
    if (
        source.get("status") not in ("consented", "declined")
        or not isinstance(decision, dict)
        or not _required(decision.get("name"))
        or not _required(decision.get("relation"))
        or decision.get("method") not in _METHODS
    ):
        raise ValueError("Invalid estimate decision")
    return {
        "name": decision["name"],
        "relation": decision["relation"],
        "method": _METHODS[decision["method"]],
        "date": _date(decision.get("decided_at")),
    }


def _charges(kind: str, source: dict) -> list[dict]:
    lines = source.get("lines")
    if not isinstance(lines, list) or not lines:
        raise ValueError("Missing document lines")
    charges = []
    total = 0
    for line in lines:
        quantity = line.get("quantity")
        rate = line.get("unit_price_paise")
        if type(quantity) is not int or quantity < 1 or type(rate) is not int or rate < 0:
            raise ValueError("Invalid quantity or price")
        if not _required(line.get("description")):
            raise ValueError("Missing item description")
        if kind == "bill":
            if line.get("kind") not in ("tariff", "additional", "emergency"):
                raise ValueError("Invalid bill charge")
            if line["kind"] == "emergency" and not _required(line.get("emergency_reason")):
                raise ValueError("Missing emergency reason")
        amount = quantity * rate
        total += amount
        charges.append({**line, "rate": _inr(rate), "amount": _inr(amount)})
    if type(source.get("total_paise")) is not int or total != source["total_paise"]:
        raise ValueError("Inconsistent document total")
    return charges


def render_patient(kind: str, paper: str, source: dict) -> bytes:
    """Render an authorized, frozen snapshot; never fetch records or remote assets."""
    if kind not in ("bill", "estimate") or paper not in ("a4", "thermal"):
        raise ValueError("Unsupported patient document")
    if not source or type(source.get("number")) is not int or source["number"] < 1:
        raise ValueError("Missing document number")
    if kind == "bill" and source.get("status") != "finalized":
        raise ValueError("Bill is not finalized")
    if kind == "estimate" and not _required(source.get("reason")):
        raise ValueError("Missing estimate reason")
    decision = _decision(source) if kind == "estimate" else None
    charges = _charges(kind, source)

    # Keep Pango out of API processes and reject invalid snapshots before layout.
    from weasyprint import CSS, HTML
    from weasyprint.urls import URLFetcher

    markup = _TEMPLATES.get_template("patient.html").render(
        thermal=paper == "thermal",
        footer_mm=_THERMAL_FOOTER_MM,
        estimate=kind == "estimate",
        source=source,
        issued=_date(source.get("issued_at")),
        decision=decision,
        charges=charges,
        total=_inr(source["total_paise"]),
        latin=_font("latin"),
        devanagari=_font("devanagari"),
    )
    fetcher = URLFetcher(allowed_protocols={"data"}, fail_on_errors=True)
    html = HTML(string=markup, url_fetcher=fetcher)
    if paper == "a4":
        return html.write_pdf()

    # Trim each receipt segment to the last complete charge, summary or end
    # marker. Anchors are CSS pixels at 96 dpi. Leave 2 mm of border/padding
    # clearance so signature fields do not move onto a fresh sheet.
    sizes = []
    for index, page in enumerate(html.render().pages, 1):
        if page.anchors:
            bottom = max(box[3] for box in page.anchors.values())
            height = ceil(bottom * 25.4 / 96) + _THERMAL_FOOTER_MM + 2
            sizes.append(f"@page :nth({index}) {{ size: 80mm {height}mm !important }}")
    return html.write_pdf(stylesheets=[CSS(string="\n".join(sizes))])

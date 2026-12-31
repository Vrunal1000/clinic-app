"""Deterministic validation shared by extraction and human review."""

import re
from collections import Counter
from decimal import Decimal

from pydantic import TypeAdapter, ValidationError

from app.schemas import TariffWrite
from app.schemas.tariff_import import ExtractedRow

MAX_ROWS = 1000
MAX_BYTES = 10 * 1024 * 1024


class ExtractionError(Exception):
    def __init__(self, code: str, headers: list[str] | None = None, *, page: int | None = None):
        super().__init__(code)
        self.code = code
        self.headers = headers or []
        self.sheet: str | None = None
        self.page = page
        self.chunk: int | None = None


_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_PRICE = re.compile(
    r"(?:₹|INR|Rs\.?|रु\.?)?\s*"
    r"([0-9]+|[1-9][0-9]{0,2}(?:,[0-9]{3})+|[1-9][0-9]?(?:,[0-9]{2})+,[0-9]{3})"
    r"(\.[0-9]{1,2})?\s*(?:/-|INR|₹)?",
    re.I,
)
_RATE = TypeAdapter(TariffWrite.model_fields["standard_rate_inr"].rebuild_annotation())


def parse_price(text: str) -> int | None:
    if len(text) > 200:
        return None
    match = _PRICE.fullmatch(text.translate(_DIGITS).strip())
    if not match:
        return None
    amount = Decimal(match[1].replace(",", "") + (match[2] or ""))
    try:
        return int(_RATE.validate_python(amount) * 100)
    except ValidationError:
        return None


# Candidate terminology, not medical sign-off. See README for the deployment gate.
GLOSSARY_VERSION = "mr-hi-1"
GLOSSARY = {
    "CBC": ["संपूर्ण रक्तपेशी मोजणी (CBC)", "पूर्ण रक्त गणना (CBC)"],
    "ECG": ["हृदयाचा विद्युत आलेख (ECG)", "हृदय की विद्युत जाँच (ECG)"],
    "USG": ["सोनोग्राफी (USG)", "अल्ट्रासाउंड (USG)"],
    "fasting": ["उपाशीपोटी", "खाली पेट"],
    "per day": ["प्रतिदिन", "प्रति दिन"],
}
_TERMS = re.compile(
    r"(?<![a-z0-9])(?:CBC|ECG|USG|EEG|CT|MRI|OPD|IPD|ICU|LFT|KFT|TSH|HbA1c|"
    r"ESR|CRP|HIV|HCV|HBsAg|IV|ECHO|X-ray|TMT|PCR|FBS|PPBS|RBS|B12)(?![a-z0-9])",
    re.I,
)
_QUALIFIERS = (
    r"\bfasting\b|उपाशी|उपवास|खाली\s*पेट",
    r"\bpost[- ]?prandial\b|जेवणानंतर|भोजन के बाद|खाने के बाद",
    r"\bper[- ]day\b|/day\b|\bdaily\b|प्रति\s*(?:दिन|दिवस)|दररोज|रोजाना",
    r"\bleft\b|डाव|बाय[ीाेँ]|बाईं",
    r"\bright\b|उजव|दाय[ीाेँ]|दाईं",
    r"\bbilateral\b|दोन्ही|दोनों",
    r"\bcontrast\b|कॉन्ट्रास्ट|कंट्रास्ट",
    r"\b(?:without|non[- ]?contrast|plain)\b|शिवाय|विना|बिना|सिवाय",
    r"\bwith\s+contrast\b|कॉन्ट्रास्ट\s*(?:सह|के साथ)|कंट्रास्ट के साथ",
    r"\b(?:follow[- ]?up|repeat)\b|पुनर्भेट|अनुवर्ती",
)


def clinical_flags(name_en: str, name_mr: str, name_hi: str) -> list[str]:
    names = [name.translate(_DIGITS) for name in (name_en, name_mr, name_hi)]
    flags = []
    if not all(n.strip() for n in names):
        flags.append("missing_name")
    elif not re.search("[a-z]", name_en, re.I) or not all(
        re.search("[अ-ह]", name) for name in (name_mr, name_hi)
    ):
        flags.append("language_review")
    if len({frozenset(_TERMS.findall(n.upper())) for n in names}) != 1:
        flags.append("protected_term")
    if len({tuple(bool(re.search(p, n, re.I)) for p in _QUALIFIERS) for n in names}) != 1:
        flags.append("qualifier_mismatch")
    if len({tuple(re.findall(r"\d+(?:\.\d+)?", n)) for n in names}) != 1:
        flags.append("clinical_number_mismatch")
    if re.search(r"\b(?:MS|PT|OT|OD|BD|RT|LT|BS|C/S|SOS)\b|\?", " ".join(names), re.I):
        flags.append("ambiguous_term")
    return flags


def flag_rows(rows: list[ExtractedRow]) -> None:
    codes = Counter(row.code.casefold() for row in rows if row.code)
    names = Counter(row.name_en.casefold() for row in rows if row.name_en)
    for row in rows:
        if "skipped" in row.flags:
            continue
        if codes[row.code.casefold()] > 1:
            row.flags.append("duplicate_code")
        if names[row.name_en.casefold()] > 1:
            row.flags.append("duplicate_name")
        if row.category is None:
            row.flags.append("missing_category")
        price = parse_price(row.price_text)
        if price is None:
            row.flags.append("uncertain_price")
        elif price == 0:
            row.flags.append("zero_price")
        if row.confidence < 0.95:
            row.flags.append("low_confidence")
        row.flags.extend(clinical_flags(row.name_en, row.name_mr, row.name_hi))


def skipped(text: str, page: int | None = None) -> ExtractedRow:
    return ExtractedRow(
        source_text=text,
        source_page=page,
        code="",
        category=None,
        name_en="",
        name_mr="",
        name_hi="",
        price_text="",
        confidence=0,
        translated=[],
        transliteration_mr="",
        transliteration_hi="",
        flags=["skipped"],
    )

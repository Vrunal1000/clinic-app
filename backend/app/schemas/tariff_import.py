"""Mirrors frontend/lib/tariff-import.ts. Model output never contains review decisions."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Name = Annotated[str, Field(max_length=200)]
Text = Annotated[str, Field(min_length=1, max_length=4096)]
Confidence = Annotated[float, Field(ge=0, le=1)]
Page = Annotated[int, Field(ge=1, le=10)]
Category = Literal["consultation", "procedure", "investigation", "room", "package"]
Language = Literal["en", "mr", "hi"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Observed(Strict):
    source_text: Text
    code: str = Field(max_length=40)
    category: Category | None
    name_en: Name
    name_mr: Name
    name_hi: Name
    price_text: Name
    confidence: Confidence


class ExtractedRow(Observed):
    source_page: Page | None
    translated: list[Language] = Field(max_length=3)
    transliteration_mr: Name
    transliteration_hi: Name
    flags: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(max_length=32)


class VisionPage(Strict):
    page: Page
    complete: bool
    rows: list[Observed] = Field(max_length=1000)
    skipped: list[Text] = Field(max_length=1000)


class Translation(Strict):
    id: int = Field(ge=0, le=999)
    en: Name
    mr: Name
    hi: Name
    transliteration_mr: Name
    transliteration_hi: Name
    confidence: Confidence


class Translations(Strict):
    items: list[Translation] = Field(min_length=1, max_length=25)

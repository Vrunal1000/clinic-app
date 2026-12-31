from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas import Input
from app.schemas.tariff_import import Category, Name


class Edit(Input):
    id: UUID | None = None
    code: str = Field(max_length=40)
    category: Category | None
    name_en: Name
    name_mr: Name
    name_hi: Name
    price_text: Name
    selected: bool
    approved: bool


class Decision(Input):
    review_revision: int = Field(ge=0)
    action: Literal["save", "add", "approve", "map", "cancel", "retry", "refresh"]
    row: Edit | None = None
    mapping: dict[str, str] | None = Field(default=None, max_length=6)


class Apply(Input):
    draft_id: UUID
    revision: int
    review_revision: int


class PublishedVersion(Input):
    version: int = Field(gt=0)


class PosterAction(PublishedVersion):
    action: Literal["retry", "displayed"]


class JobRef(BaseModel):
    job_id: UUID
    status: str


class ReviewRow(Edit):
    id: UUID
    source_text: str = Field(max_length=4096)
    source_page: int | None
    flags: list[str]
    translated: list[str]
    transliteration_mr: Name
    transliteration_hi: Name
    eligible: bool
    action: Literal["add", "update", "unchanged", "exclude"]


class Review(JobRef, Apply):
    error: str | None
    headers: list[str]
    mapping_sheet: str | None
    rows: list[ReviewRow]
    warnings: list[str]
    counts: dict[str, int]


class DisplayRate(BaseModel):
    name_en: str
    name_mr: str
    name_hi: str
    category: Category
    standard_rate_inr: str
    description_en: str
    description_mr: str
    description_hi: str


class Change(BaseModel):
    code: str
    before: DisplayRate | None
    after: DisplayRate | None


class Poster(BaseModel):
    status: str
    version: int
    displayed: bool


class Dashboard(BaseModel):
    draft_id: UUID
    revision: int
    version: int
    live_version: int | None
    website_live: bool
    owner: bool
    warnings: list[str]
    jobs: list[JobRef]
    changes: list[Change]
    poster: Poster | None

import re
import unicodedata
from datetime import date, datetime, time, timedelta, timezone
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

Status = Literal["new", "contacted", "closed"]
RequestType = Literal["appointment", "callback"]
IST = timezone(timedelta(hours=5, minutes=30))


class AppointmentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    name: str = Field(min_length=1, max_length=100)
    mobile: str = Field(max_length=24)
    request_type: RequestType
    preferred_date: date | None = None
    preferred_time: time | None = None
    consent: StrictBool

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        name = unicodedata.normalize("NFC", value).strip(" ")
        if not any(ch.isalpha() for ch in name) or any(
            unicodedata.category(ch)[0] not in "LM" and ch not in " .'-’\u200c\u200d" for ch in name
        ):
            raise ValueError("Enter your name")
        return name

    @field_validator("mobile")
    @classmethod
    def validate_mobile(cls, value: str) -> str:
        number = value.translate(str.maketrans("०१२३४५६७८९", "0123456789", " -"))
        match = re.fullmatch(r"(?:\+?91|0)?([6-9][0-9]{9})", number)
        if not match:
            raise ValueError("Invalid Indian mobile number")
        return match[1]

    @field_validator("preferred_date", mode="before")
    @classmethod
    def validate_date(cls, value):
        if value is None:
            return None
        if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            raise ValueError("Invalid date")
        return date.fromisoformat(value)

    @field_validator("preferred_time", mode="before")
    @classmethod
    def validate_time(cls, value):
        if value is None:
            return None
        if not isinstance(value, str) or not re.fullmatch(r"[0-9]{2}:[0-9]{2}", value):
            raise ValueError("Invalid time")
        return time.fromisoformat(value)

    @model_validator(mode="after")
    def validate_preference(self):
        if self.preferred_date:
            end = datetime.combine(self.preferred_date, self.preferred_time or time.max, IST)
            if end <= datetime.now(IST):
                raise ValueError("Choose a future preference")
        return self

    @field_validator("consent")
    @classmethod
    def consent_required(cls, value: bool) -> bool:
        if not value:
            raise ValueError("Consent required")
        return value


class AppointmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    created_at: datetime
    name: str
    mobile: str
    request_type: RequestType
    preferred_date: date | None
    preferred_time: time | None
    status: Status


class AppointmentPage(BaseModel):
    items: list[AppointmentRead]
    total: int


class AppointmentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_status: Status
    status: Status

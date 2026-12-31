from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas import Input, Text

Name = Annotated[str, Field(min_length=1, max_length=160)]
Phone = Annotated[str, Field(max_length=30)]
Reason = Annotated[str, Field(min_length=1, max_length=1000)]


class BillingInput(Input):
    @field_validator("*")
    @classmethod
    def reject_null_byte(cls, value):
        if isinstance(value, str) and "\0" in value:
            raise ValueError("Invalid text")
        return value


class BillCreate(BillingInput):
    patient_name: Name
    patient_phone: Phone = ""


class BillPatch(BillingInput):
    patient_name: Name | None = None
    patient_phone: Phone | None = None

    @model_validator(mode="after")
    def require_change(self):
        if not self.model_fields_set or None in self.model_dump(exclude_unset=True).values():
            raise ValueError("Provide at least one patient field")
        return self


class EstimateCreate(BillCreate):
    reason: Reason


class EstimateDecision(BillingInput):
    decision: Literal["consented", "declined"]
    name: Name
    relation: str = Field(min_length=1, max_length=100)
    method: Literal["signed_paper", "signed_screen"]


class BillCancellation(BillingInput):
    reason: str = Field(min_length=3, max_length=1000)


class Charge(BillingInput):
    quantity: int = Field(strict=True, ge=1, le=10000)
    unit_price_paise: int = Field(strict=True, ge=0, le=10_000_000_000)


class EstimateCharge(Charge):
    description: Text
    tariff_item_id: UUID | None = None


class TariffCharge(Charge):
    kind: Literal["tariff"]
    tariff_item_id: UUID


class AdditionalCharge(Charge):
    kind: Literal["additional"]
    estimate_line_id: UUID


class EmergencyCharge(Charge):
    kind: Literal["emergency"]
    description: Text
    emergency_reason: Reason


BillCharge = Annotated[
    TariffCharge | AdditionalCharge | EmergencyCharge, Field(discriminator="kind")
]


class BillingRate(BaseModel):
    id: UUID
    code: str
    name_en: str
    standard_rate_paise: int


class BillingLine(BaseModel):
    id: UUID
    description: str
    quantity: int
    unit_price_paise: int
    kind: Literal["tariff", "additional", "emergency"] | None
    estimate_line_id: UUID | None
    tariff_item_id: UUID | None
    emergency_reason: str | None


class BillingRecord(BaseModel):
    id: UUID
    revision: UUID
    patient_name: str
    patient_phone: str
    number: int | None
    total_paise: int
    created_at: datetime
    lines: list[BillingLine]


class BillRead(BillingRecord):
    status: Literal["draft", "finalized", "cancelled"]
    cancel_reason: str | None
    replaces_bill_id: UUID | None


class EstimateRead(BillingRecord):
    status: Literal["draft", "issued", "consented", "declined"]
    reason: str

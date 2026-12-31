from datetime import date, datetime, time
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base, Owned


class Appointment(Owned, Base):
    __tablename__ = "appointments"

    request_id: Mapped[UUID]
    name: Mapped[str] = mapped_column(sa.String(100))
    mobile: Mapped[str] = mapped_column(sa.String(10))
    request_type: Mapped[str]
    preferred_date: Mapped[date | None]
    preferred_time: Mapped[time | None]
    consented_at: Mapped[datetime]
    status: Mapped[str] = mapped_column(server_default="new")

    __table_args__ = (
        sa.UniqueConstraint("establishment_id", "request_id"),
        sa.CheckConstraint("length(trim(name)) > 0"),
        sa.CheckConstraint("mobile ~ '^[6-9][0-9]{9}$'"),
        sa.CheckConstraint("request_type IN ('appointment','callback')"),
        sa.CheckConstraint("status IN ('new','contacted','closed')"),
        sa.Index("ix_appointments_inbox", "establishment_id", "created_at", "id"),
        sa.Index("ix_appointments_expiry", "created_at"),
    )

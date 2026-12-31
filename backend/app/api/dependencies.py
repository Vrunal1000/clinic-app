from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select

from app.core.security import subject
from app.db.session import Db, set_context
from app.models import Establishment, User
from app.schemas import UserRead


async def get_current_user(
    db: Db,
    auth: Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))],
) -> UserRead:
    if not auth:
        raise HTTPException(401, "Sign in required")
    uid = subject(auth.credentials)
    await set_context(db, uid)
    row = (
        await db.execute(
            select(User.id, User.full_name, User.email, User.role, User.establishment_id).where(
                User.id == uid, User.is_active
            )
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(401, "Account unavailable")
    user = UserRead.model_validate(row)
    if user.establishment_id:
        await set_context(db, uid, user.establishment_id)
        active = await db.scalar(
            select(Establishment.id).where(
                Establishment.id == user.establishment_id, Establishment.is_active
            )
        )
        if not active:
            raise HTTPException(401, "Account unavailable")
    return user


Actor = Annotated[UserRead, Depends(get_current_user)]


def get_current_tenant(user: Actor) -> UUID:
    if not user.establishment_id:
        raise HTTPException(403, "A clinic account is required")
    return user.establishment_id


Tenant = Annotated[UUID, Depends(get_current_tenant)]


def require_owner(user: Actor, tenant: Tenant) -> UUID:
    if user.role != "clinic_owner":
        raise HTTPException(403, "Owner access required")
    return tenant


Owner = Annotated[UUID, Depends(require_owner)]


def require_tariff_manager(user: Actor, tenant: Tenant) -> UUID:
    if user.role not in {"clinic_owner", "clinic_admin"}:
        raise HTTPException(403, "Tariff manager access required")
    return tenant


TariffManager = Annotated[UUID, Depends(require_tariff_manager)]


def require_platform(user: Actor):
    if user.role != "superadmin":
        raise HTTPException(403, "Platform access required")

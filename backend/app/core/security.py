from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
from fastapi import HTTPException
from pwdlib import PasswordHash

from app.core.config import settings
from app.schemas import Token

passwords = PasswordHash.recommended()
ISSUER = "clinic-api"
AUDIENCE = "clinic-staff"


def token_for(user_id: UUID) -> Token:
    now = datetime.now(UTC)
    seconds = settings.token_seconds
    encoded = jwt.encode(
        {
            "iss": ISSUER,
            "aud": AUDIENCE,
            "sub": str(user_id),
            "iat": now,
            "exp": now + timedelta(seconds=seconds),
        },
        settings.jwt_secret.get_secret_value(),
        algorithm="HS256",
    )
    return Token(access_token=encoded, expires_in=seconds)


def subject(token: str) -> UUID:
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret.get_secret_value(),
            algorithms=["HS256"],
            issuer=ISSUER,
            audience=AUDIENCE,
            options={"require": ["iat", "exp", "sub", "iss", "aud"]},
        )
        return UUID(claims["sub"])
    except (jwt.InvalidTokenError, ValueError, TypeError) as exc:
        raise HTTPException(401, "Invalid or expired session") from exc

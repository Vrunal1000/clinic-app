import hashlib
import secrets

from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy import text
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import Actor
from app.core.security import passwords, token_for
from app.schemas import Login, Token, UserRead

router = APIRouter(prefix="/auth", tags=["authentication"])
dummy = passwords.hash(secrets.token_urlsafe(32))


@router.post("/login")
async def login(data: Login, request: Request, response: Response) -> Token:
    email = data.email.lower()
    # The transport peer is the shared Next.js server. Per-client IP limits
    # belong at trusted ingress, not on this connection or forwarded headers.
    key = hashlib.sha256(f"email:{email}".encode()).hexdigest()
    async with request.app.state.sessions.begin() as db:
        # Reserve before verification so concurrent requests count, without
        # holding a row lock or pooled connection during Argon2 verification.
        allowed, started = (
            await db.execute(text("SELECT clinic.login_attempt(:key,10), now()"), {"key": key})
        ).one()
        row = (
            (
                await db.execute(text("SELECT * FROM clinic.credentials(:email)"), {"email": email})
            ).one_or_none()
            if allowed
            else None
        )
    if not allowed:
        raise HTTPException(429, "Too many login attempts. Try again in five minutes.")
    valid = await run_in_threadpool(
        passwords.verify, data.password.get_secret_value(), row.hashed_password if row else dummy
    )
    if not valid or not row:
        raise HTTPException(401, "Incorrect email or password")
    async with request.app.state.sessions.begin() as db:
        await db.execute(
            text("SELECT clinic.login_succeeded(:key,:started)"),
            {"key": key, "started": started},
        )
    response.headers["Cache-Control"] = "no-store"
    return token_for(row.id)


@router.get("/me")
async def me(user: Actor) -> UserRead:
    return user

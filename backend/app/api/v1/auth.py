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
    ip = request.client.host if request.client else "unknown"
    # Commit counters independently of authentication failures. Never retain raw identifiers.
    async with request.app.state.sessions.begin() as db:
        allowed = True
        for key, quota in [(f"ip:{ip}", 120), (f"email:{email}", 10)]:
            allowed &= await db.scalar(
                text("SELECT clinic.login_attempt(:key,:quota)"),
                {"key": hashlib.sha256(key.encode()).hexdigest(), "quota": quota},
            )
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
    response.headers["Cache-Control"] = "no-store"
    return token_for(row.id)


@router.get("/me")
async def me(user: Actor) -> UserRead:
    return user

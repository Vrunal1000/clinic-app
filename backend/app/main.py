from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.exceptions import HTTPException

from app.api.v1 import auth, establishments, practitioners, public, tariffs
from app.core.config import settings
from app.db.session import Db

CODES = {
    401: "UNAUTHENTICATED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    422: "VALIDATION_FAILED",
    429: "RATE_LIMITED",
    503: "UNAVAILABLE",
}


def error(request, status, message, code=None):
    return JSONResponse(
        status_code=status,
        content={
            "error": {
                "code": code or CODES.get(status, "REQUEST_FAILED"),
                "message": message,
                "request_id": request.state.request_id,
            }
        },
        headers={"WWW-Authenticate": "Bearer"} if status == 401 else None,
    )


def create_app(database_url: str = settings.database_url) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app):
        engine = create_async_engine(database_url, pool_pre_ping=True, hide_parameters=True)
        try:
            async with engine.connect() as db:
                safe = await db.scalar(
                    text("""SELECT NOT (rolsuper OR rolbypassrls)
                  AND current_user='clinic_runtime' FROM pg_roles WHERE rolname=current_user""")
                )
                if not safe:
                    raise RuntimeError("Refusing to serve with a privileged database role")
            app.state.sessions = async_sessionmaker(engine, expire_on_commit=False)
            yield
        finally:
            await engine.dispose()

    app = FastAPI(title="Clinic API", version="1.0.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.staff_origin],
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def boundary(request: Request, call_next):
        request.state.request_id = uuid4().hex
        origin = request.headers.get("origin")
        if (
            request.method not in ("GET", "HEAD", "OPTIONS")
            and origin
            and origin != settings.staff_origin
        ):
            return error(request, 403, "Origin not allowed")
        response = await call_next(request)
        response.headers["X-Request-Id"] = request.state.request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        return error(request, exc.status_code, exc.detail)

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        # FastAPI's default validation details include raw inputs, including passwords.
        return error(request, 422, "Check the submitted fields")

    @app.exception_handler(DBAPIError)
    async def database_error(request, exc):
        sqlstate = getattr(exc.orig, "sqlstate", None)
        if sqlstate == "P1001":
            return error(
                request,
                422,
                "At least one active service and all translations are required",
                "TRANSLATION_MISSING",
            )
        if sqlstate in ("23505", "23503", "40001", "40P01"):
            return error(request, 409, "Record conflict. Refresh and retry.")
        if sqlstate == "42501":
            return error(request, 403, "Access denied")
        if sqlstate == "23514":
            return error(request, 422, "Record violates a data constraint")
        return error(request, 503, "Database operation unavailable")

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/api/v1/health")
    async def ready(db: Db):
        await db.execute(text("SELECT 1 FROM establishments LIMIT 0"))
        return {"status": "ready"}

    for module in (auth, public, establishments, practitioners, tariffs):
        app.include_router(module.router, prefix="/api/v1")
    return app


app = create_app()

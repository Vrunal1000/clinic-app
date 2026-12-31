from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.exceptions import HTTPException

from app.api.v1 import (
    ai,
    appointments,
    auth,
    billing,
    documents,
    establishments,
    posters,
    practitioners,
    public,
    tariffs,
)
from app.core.config import settings
from app.db.session import Db
from app.services.billing import ERRORS as BILLING_ERRORS

CODES = {
    401: "UNAUTHENTICATED",
    402: "PLAN_REQUIRED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    422: "VALIDATION_FAILED",
    429: "RATE_LIMITED",
    503: "UNAVAILABLE",
}


class ErrorDetail(BaseModel):
    code: str
    message: str
    request_id: str


class ErrorResponse(BaseModel):
    error: ErrorDetail


def errors(*statuses: int):
    return {status: {"model": ErrorResponse, "description": CODES[status]} for status in statuses}


def error(request, status, message, code=None):
    detail = ErrorDetail(
        code=code or CODES.get(status, "REQUEST_FAILED"),
        message=message,
        request_id=request.state.request_id,
    )
    return JSONResponse(
        status_code=status,
        content=ErrorResponse(error=detail).model_dump(),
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
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Draft-Revision"],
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
            response = error(request, 403, "Origin not allowed")
        else:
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
            code = getattr(exc.orig.__cause__, "constraint_name", None)
            if code in BILLING_ERRORS:
                status, message = BILLING_ERRORS[code]
                return error(request, status, message, code)
            return error(request, 422, "Record violates a data constraint")
        return error(request, 503, "Database operation unavailable")

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/api/v1/health", responses=errors(503))
    async def ready(db: Db):
        await db.execute(text("SELECT 1 FROM establishments LIMIT 0"))
        return {"status": "ready"}

    app.include_router(public.router, prefix="/api/v1", responses=errors(404, 422, 503))
    for module in (billing, posters):
        app.include_router(
            module.router,
            prefix="/api/v1",
            responses=errors(401, 402, 403, 404, 409, 422, 429, 503),
        )
    for module in (ai, appointments, documents):
        app.include_router(
            module.router, prefix="/api/v1", responses=errors(401, 403, 404, 409, 422, 429, 503)
        )
    app.include_router(auth.router, prefix="/api/v1", responses=errors(401, 403, 422, 429, 503))
    for module in (establishments, practitioners, tariffs):
        app.include_router(
            module.router, prefix="/api/v1", responses=errors(401, 403, 404, 409, 422, 503)
        )
    return app


app = create_app()

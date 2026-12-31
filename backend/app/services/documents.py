"""Private object access. Only server-generated identifiers enter object names."""

import logging
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from threading import BoundedSemaphore
from uuid import UUID

from app.core.config import settings
from app.services import storage
from app.services.certificate_preview import content_type

_decoders = BoundedSemaphore(2)
MAX_PRINT = 32 * 1024**2
log = logging.getLogger(__name__)


def render_preview(data: bytes) -> bytes:
    if not _decoders.acquire(blocking=False):
        raise RuntimeError("Certificate validation busy")
    try:
        env = {
            key: value
            for key, value in os.environ.items()
            if key.upper() in {"PATH", "SYSTEMROOT", "TEMP", "TMP", "LANG", "WINDIR"}
        }
        env["PYTHONPATH"] = str(Path(__file__).resolve().parents[2])
        with tempfile.TemporaryDirectory() as sandbox:
            result = subprocess.run(
                [sys.executable, "-P", "-m", "app.services.certificate_preview"],
                input=data,
                cwd=sandbox,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=30,
            )
    finally:
        _decoders.release()
    if result.returncode == 2:
        raise ValueError("Invalid certificate")
    if result.returncode or len(result.stdout) > storage.MAX_UPLOAD:
        raise RuntimeError("Certificate preview failed")
    if content_type(result.stdout) != "image/jpeg":
        raise RuntimeError("Unexpected preview type")
    return result.stdout


def certificate_key(tenant: UUID, document: UUID, *, preview: bool = False) -> str:
    suffix = "preview.jpg" if preview else "original"
    return f"certificates/{tenant}/{document}/{suffix}"


def remove_certificate(tenant: UUID, document: UUID):
    # Revocation is authoritative in PostgreSQL even if physical cleanup must be retried.
    for preview in (True, False):
        try:
            storage.client().delete_object(
                Bucket=settings.tariff_bucket,
                Key=certificate_key(tenant, document, preview=preview),
            )
        except Exception:
            log.warning("Failed to remove retired certificate object: %s", document)


def save_certificate(tenant: UUID, document: UUID, data: bytes, mime: str, image: bytes):
    try:
        storage.put(certificate_key(tenant, document), data, mime)
        storage.put(certificate_key(tenant, document, preview=True), image, "image/jpeg")
    except Exception:
        remove_certificate(tenant, document)
        raise


def qr_template() -> str:
    host = "{slug}." + settings.root_domain
    return (
        f"https://{host}/en" if settings.environment == "production" else f"http://{host}:3000/en"
    )


def poster_key(tenant: UUID, document: UUID, artifact: UUID) -> str:
    return f"posters/private/{tenant}/{document}/{artifact}.pdf"


def patient_key(tenant: UUID, document: UUID, artifact: UUID) -> str:
    return f"patient-print/{tenant}/{document}/{artifact}.pdf"


def read_document(key: str, mime: str) -> bytes:
    limit = MAX_PRINT if key.startswith(("posters/", "patient-print/")) else storage.MAX_UPLOAD
    body = storage.client().get_object(Bucket=settings.tariff_bucket, Key=key)["Body"]
    try:
        data = body.read(limit + 1)
    finally:
        body.close()
    if len(data) > limit or content_type(data) != mime:
        raise ValueError("Unexpected document in private storage")
    return data

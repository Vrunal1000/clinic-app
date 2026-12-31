"""No public objects or client-supplied object names. Downloads go through the staff API."""

from datetime import UTC, datetime, timedelta
from functools import cache

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.core.config import settings

MAX_UPLOAD = 10 * 1024 * 1024


@cache
def client():
    options = {
        "config": Config(connect_timeout=4, read_timeout=20, retries={"total_max_attempts": 2})
    }
    if settings.environment == "production":
        if not settings.tariff_india_verified or settings.tariff_bucket == "clinic-tariffs-local":
            raise RuntimeError("Private India storage has not been verified")
        options.update(region_name="ap-south-1", endpoint_url="https://s3.ap-south-1.amazonaws.com")
    else:
        options.update(
            endpoint_url=settings.tariff_local_endpoint,
            region_name="us-east-1",
            aws_access_key_id=settings.tariff_local_key,
            aws_secret_access_key=settings.tariff_local_secret.get_secret_value(),
        )
    s3 = boto3.client("s3", **options)
    if settings.environment == "production":
        if (
            s3.get_bucket_location(Bucket=settings.tariff_bucket)["LocationConstraint"]
            != "ap-south-1"
        ):
            raise RuntimeError("Unexpected storage location")
        block = s3.get_public_access_block(Bucket=settings.tariff_bucket)[
            "PublicAccessBlockConfiguration"
        ]
        if len(block) != 4 or not all(block.values()):
            raise RuntimeError("Storage must block public access")
    else:
        try:
            s3.head_bucket(Bucket=settings.tariff_bucket)
        except ClientError as exc:
            if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
                raise
            s3.create_bucket(Bucket=settings.tariff_bucket)
    return s3


def put(key: str, data: bytes, mime: str = "application/octet-stream"):
    encryption = {}
    if settings.environment == "production" and key.startswith("patient-print/"):
        encryption = {"ServerSideEncryption": "AES256"}
    client().put_object(
        Bucket=settings.tariff_bucket,
        Key=key,
        Body=data,
        ContentType=mime,
        CacheControl="private, no-store",
        **encryption,
    )


def get(key: str) -> bytes:
    body = client().get_object(Bucket=settings.tariff_bucket, Key=key)["Body"]
    try:
        if key.startswith("imports/"):
            data = body.read(MAX_UPLOAD + 1)
            if len(data) > MAX_UPLOAD:
                raise ValueError("Upload exceeds size limit")
            return data
        return body.read()
    finally:
        body.close()


def purge():
    """Include abandoned object writes, even if the corresponding SQL transaction rolled back."""
    s3 = client()
    _purge_prefix(s3, "patient-print/", datetime.now(UTC) - timedelta(hours=2))
    cutoff = datetime.now(UTC) - timedelta(days=7)
    # Never expire the separately managed current public rate card.
    for prefix in ("imports/", "posters/private/"):
        _purge_prefix(s3, prefix, cutoff)


def _purge_prefix(s3, prefix: str, cutoff: datetime):
    pages = s3.get_paginator("list_objects_v2").paginate(
        Bucket=settings.tariff_bucket, Prefix=prefix
    )
    for page in pages:
        expired = [
            {"Key": obj["Key"]} for obj in page.get("Contents", []) if obj["LastModified"] <= cutoff
        ]
        if expired:
            result = s3.delete_objects(Bucket=settings.tariff_bucket, Delete={"Objects": expired})
            if result.get("Errors"):
                raise RuntimeError("Incomplete object purge")

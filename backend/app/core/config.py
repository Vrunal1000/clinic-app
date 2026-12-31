import secrets
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url

from app.services.hosts import normalize_host


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    environment: Literal["local", "test", "production"] = "local"
    root_domain: str = "localhost"
    staff_origin: str = "http://app.localhost:3000"
    database_url: str = Field(
        default="postgresql+asyncpg://clinic_runtime:local_runtime_only@127.0.0.1:5433/clinic",
        repr=False,
    )
    jwt_secret: SecretStr = Field(default_factory=lambda: SecretStr(secrets.token_urlsafe(48)))
    token_seconds: int = Field(default=900, ge=60, le=3600)
    tariff_imports_enabled: bool = True
    tariff_daily_limit: int = Field(default=10, ge=1, le=100)
    tariff_india_verified: bool = False
    tariff_bucket: str = "clinic-tariffs-local"
    tariff_local_endpoint: str = "http://127.0.0.1:9000"
    tariff_local_key: str = "localclinic"
    tariff_local_secret: SecretStr = SecretStr("local-dev-storage-only")
    tariff_ai_enabled: bool = False
    tariff_ai_india_verified: bool = False
    tariff_ai_project: str = ""
    tariff_ai_token: SecretStr = SecretStr("")
    tariff_ai_approved_glossary: str = ""

    @field_validator("root_domain")
    @classmethod
    def normalize_root(cls, value: str) -> str:
        return normalize_host(value)

    @model_validator(mode="after")
    def check_environment(self):
        if len(self.jwt_secret.get_secret_value()) < 32:
            raise ValueError("Use a random JWT secret of at least 32 bytes")
        if self.environment == "production":
            if not {"jwt_secret", "database_url"} <= self.model_fields_set:
                raise ValueError("Production requires JWT_SECRET and DATABASE_URL")
            if (
                self.root_domain == "localhost"
                or self.staff_origin != f"https://app.{self.root_domain}"
            ):
                raise ValueError("Configure the production root and HTTPS staff origin")
            if make_url(self.database_url).username != "clinic_runtime":
                raise ValueError("Production must use the restricted runtime role")
        return self


settings = Settings()

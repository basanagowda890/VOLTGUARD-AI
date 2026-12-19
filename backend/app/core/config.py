from functools import lru_cache
from pathlib import Path
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parents[2]
ENV_FILE_PATH = BASE_DIR / ".env"


class Settings(BaseSettings):
    """Application settings loaded from backend/.env via absolute path."""

    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE_PATH),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = Field(default="VoltGuard AI Backend")
    app_env: str = Field(default="development")
    app_version: str = Field(default="0.1.0")
    log_level: str = Field(default="INFO")

    # Supabase configuration (never hardcode secrets or expose secret keys to frontend)
    supabase_url: str = Field(default="")
    supabase_publishable_key: str = Field(default="")
    supabase_secret_key: str = Field(default="")
    supabase_db_url: str = Field(default="")

    # Frontend CORS origin (comma-separated)
    frontend_url: str = Field(default="http://localhost:5173,http://127.0.0.1:5173")

    # Dataset upload & batch processing configuration (500 MB = 500 * 1024 * 1024 = 524288000 bytes)
    max_dataset_upload_bytes: int = Field(default=524288000, ge=1024)
    csv_chunk_rows: int = Field(default=5000, ge=100, le=50000)
    dataset_batch_size: int = Field(default=1000, ge=50, le=10000)
    dataset_storage_bucket: str = Field(default="datasets")

    @field_validator(
        "supabase_url",
        "supabase_publishable_key",
        "supabase_secret_key",
        "supabase_db_url",
        "frontend_url",
        mode="before",
    )
    @classmethod
    def clean_env_string(cls, value: object) -> str:
        if value is None:
            return ""
        text = str(value).strip()
        if len(text) >= 2 and (
            (text.startswith('"') and text.endswith('"'))
            or (text.startswith("'") and text.endswith("'"))
        ):
            text = text[1:-1].strip()
        return text

    @property
    def cors_origins(self) -> list[str]:
        raw_origins = [o.strip().rstrip("/") for o in self.frontend_url.split(",") if o.strip()]
        if not raw_origins:
            raw_origins = ["http://localhost:5173", "http://127.0.0.1:5173"]

        expanded: list[str] = []
        for origin in raw_origins:
            if origin not in expanded:
                expanded.append(origin)
            if "://localhost" in origin:
                alt = origin.replace("://localhost", "://127.0.0.1", 1)
                if alt not in expanded:
                    expanded.append(alt)
            elif "://127.0.0.1" in origin:
                alt = origin.replace("://127.0.0.1", "://localhost", 1)
                if alt not in expanded:
                    expanded.append(alt)

        return expanded

    @property
    def is_supabase_configured(self) -> bool:
        return bool(self.supabase_url and self.supabase_publishable_key)

    @property
    def is_database_configured(self) -> bool:
        return bool(self.supabase_db_url)


@lru_cache
def get_settings() -> Settings:
    return Settings()

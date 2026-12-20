"""Configuration lue depuis backend/.env. Les clés ne sortent jamais du serveur."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    fred_api_key: str = ""
    twelvedata_api_key: str = ""
    fmp_api_key: str = ""
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-opus-5-5"
    sec_user_agent: str = ""
    quote_cache_seconds: int = 60
    database_path: Path = BACKEND_DIR / "data" / "terminal.db"


@lru_cache
def get_settings() -> Settings:
    return Settings()

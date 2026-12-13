from __future__ import annotations

import hashlib
import hmac
import logging
import os
from pathlib import Path
import sys
from typing import Any, Dict, List, Literal, Optional

from dotenv import load_dotenv
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger("ia_juridica.config")

_BACKEND_ENV_FILE = Path(__file__).resolve().parents[1] / ".env"
_RUNNING_PYTEST = "pytest" in sys.modules or bool(os.getenv("PYTEST_CURRENT_TEST"))
if not _RUNNING_PYTEST and _BACKEND_ENV_FILE.is_file():
    # Process environment (for example Cloud Run or dev:full) prevails over backend/.env.
    load_dotenv(_BACKEND_ENV_FILE, override=False)

_DEFAULT_SECRET_KEY = "your-secret-key-change-in-production"
_DEFAULT_JWT_SECRET = "CLAVE_SECRETA_DESAROLLO_IA_JURIDICA"
_DEFAULT_JWT_REFRESH_SECRET = "CLAVE_REFRESH_DESAROLLO_IA_JURIDICA"
_DEFAULT_ANON_SESSION_SECRET = "local-development-session-secret-change-me"
_PLACEHOLDER_SECRET_MARKERS = (
    "change-in-production",
    "change_in_production",
    "replace-with",
    "replace_with",
)


def _is_placeholder_secret(value: str, *defaults: str) -> bool:
    normalized = (value or "").strip().lower()
    if not normalized or value in defaults:
        return True
    return any(marker in normalized for marker in _PLACEHOLDER_SECRET_MARKERS)


class Settings(BaseSettings):
    """Configuración centralizada del sistema IA Jurídica."""

    model_config = SettingsConfigDict(
        env_file=None if _RUNNING_PYTEST else _BACKEND_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Servidor y entorno
    APP_NAME: str = "IA Jurídica"
    APP_VERSION: str = "v8"
    DEBUG: bool = False
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    ENVIRONMENT: str = "development"

    # Base de datos (SurrealDB v4; puerto host 8010 porque 8000 pertenece a FastAPI)
    SURREAL_URL: str = "ws://127.0.0.1:8010/rpc"
    SURREAL_USER: str = "root"
    SURREAL_PASSWORD: str = "root"
    SURREAL_NAMESPACE: str = "ia_juridica"

    # Redis
    REDIS_URL: str = "redis://127.0.0.1:6379"

    # Seguridad, sesiones y JWT
    SECRET_KEY: str = _DEFAULT_SECRET_KEY
    JWT_SECRET_KEY: str = _DEFAULT_JWT_SECRET
    JWT_REFRESH_SECRET_KEY: str = _DEFAULT_JWT_REFRESH_SECRET
    JWT_ALGORITHM: str = "HS256"
    ANONYMOUS_SESSION_SECRET: str = _DEFAULT_ANON_SESSION_SECRET
    ANONYMOUS_SESSION_COOKIE_NAME: str = "ia_juridica_session"
    ANONYMOUS_SESSION_COOKIE_DOMAIN: Optional[str] = None
    ANONYMOUS_SESSION_COOKIE_SAMESITE: str = "lax"
    ANONYMOUS_SESSION_COOKIE_SECURE: bool = False
    ANONYMOUS_SESSION_TTL_DAYS: int = 30
    ADMIN_ENDPOINTS_ENABLED: bool = False
    ADMIN_API_KEY: Optional[str] = None
    API_DOCS_ENABLED: Optional[bool] = None

    # OAuth 2.0 Google
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8000/auth/google/callback"
    GOOGLE_FRONTEND_CALLBACK_URI: str = "http://localhost:3000/auth/callback"
    GOOGLE_AUTHORIZATION_URL: str = "https://accounts.google.com/o/oauth2/v2/auth"
    GOOGLE_TOKEN_URL: str = "https://oauth2.googleapis.com/token"
    GOOGLE_USERINFO_URL: str = "https://www.googleapis.com/oauth2/v2/userinfo"

    # Recuperación SAT híbrida con Voyage dense + rerank (cacheados en SurrealDB sat_voyage)
    RAG_ENGINE: str = "sat"
    SAT_AS_OF: Optional[str] = None
    SAT_VOYAGE_ENABLED: bool = True
    VOYAGE_API_KEY: SecretStr = SecretStr("")
    VOYAGE_DIMENSION: Literal[256, 512, 1024, 2048] = 1024
    VOYAGE_DAILY_REQUESTS: int = Field(default=1000, ge=1, le=50000)
    VOYAGE_DAILY_TOKEN_RESERVATION: int = Field(default=2000000, ge=1)
    VOYAGE_REQUESTS_PER_MINUTE: int = Field(default=60, ge=1)
    VOYAGE_TOKEN_BOUND_PER_MINUTE: int = Field(default=120000, ge=1)
    VOYAGE_RERANK_MAX_BYTES: int = Field(default=32000, ge=4096, le=550000)

    # Cohere (LLM principal, chunking semántico y harness)
    COHERE_API_KEY: str = ""
    COHERE_EMBED_MODEL: str = "embed-v5.0-fast"
    COHERE_RERANK_MODEL: str = "rerank-v5.0-fast"
    COHERE_LLM_MODEL: str = "command-a-plus-05-2026"
    COHERE_MAX_TOKENS: int = 4096
    COHERE_TEMPERATURE: float = 0.25
    COHERE_THINKING_ENABLED: bool = False
    COHERE_THINKING_TOKEN_BUDGET: Optional[int] = Field(default=None, ge=1)
    EMBEDDING_DIM: int = 1024
    EMBEDDING_BATCH_SIZE: int = 96
    RERANK_TOP_K: int = 5
    RERANK_CANDIDATES: int = 50

    # Rate limiting y timeouts
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_STORAGE_URI: str = "memory://"
    LLM_RATE_LIMIT: str = "10/minute"
    TTS_RATE_LIMIT: str = "60/minute"
    CONVERSATION_CREATE_RATE_LIMIT: str = "20/hour"
    ADMIN_RATE_LIMIT: str = "5/hour"
    TELEMETRY_RATE_LIMIT: str = "120/minute"
    FEEDBACK_RATE_LIMIT: str = "30/hour"
    QUALITY_RATE_LIMIT: str = "60/minute"
    SESSION_BOOTSTRAP_RATE_LIMIT: str = "20/hour"
    STREAM_PIPELINE_TIMEOUT_SECONDS: float = 120.0
    # Red de seguridad del watchdog de StreamGuard: debe superar al plazo del pipeline.
    STREAM_IDLE_TIMEOUT_SECONDS: float = 135.0
    # Cola de feedback (JSON local). Con disco efímero se pierde al reiniciar.
    FEEDBACK_DIR: str = "./data/feedback"

    # CORS
    CORS_ORIGINS: List[str] = ["http://localhost:3000", "http://localhost:3001"]
    CORS_ALLOW_CREDENTIALS: bool = True
    CORS_ALLOW_METHODS: List[str] = ["GET", "POST", "PUT", "DELETE", "OPTIONS"]
    CORS_ALLOW_HEADERS: List[str] = ["Content-Type", "X-API-Key", "X-Request-ID", "Authorization", "Cookie"]

    # Archivos, evaluación, traducción y caché LLM
    MAX_FILE_SIZE: int = 50 * 1024 * 1024
    EVALUATION_ENABLED: bool = True
    TRANSLATION_ENABLED: bool = True
    CACHE_TTL: int = 3600
    CACHE_MAX_SIZE: int = 128

    def model_post_init(self, __context: Any) -> None:
        if (
            self.JWT_SECRET_KEY == _DEFAULT_JWT_SECRET
            and not _is_placeholder_secret(self.SECRET_KEY, _DEFAULT_SECRET_KEY)
        ):
            self.JWT_SECRET_KEY = self.SECRET_KEY
        if (
            self.JWT_REFRESH_SECRET_KEY == _DEFAULT_JWT_REFRESH_SECRET
            and not _is_placeholder_secret(self.JWT_SECRET_KEY, _DEFAULT_JWT_SECRET)
        ):
            self.JWT_REFRESH_SECRET_KEY = hmac.new(
                self.JWT_SECRET_KEY.encode("utf-8"),
                b"jwt-refresh",
                hashlib.sha256,
            ).hexdigest()

    def is_development(self) -> bool:
        return self.DEBUG or self.ENVIRONMENT.lower() == "development"

    def is_production(self) -> bool:
        return not self.is_development()

    def docs_enabled(self) -> bool:
        if self.API_DOCS_ENABLED is not None:
            return self.API_DOCS_ENABLED
        return self.is_development()

    def session_cookie_secure(self) -> bool:
        return self.is_production() or self.ANONYMOUS_SESSION_COOKIE_SECURE

    def get_cohere_config(self) -> Dict[str, Any]:
        """Configuración de Cohere (principal)."""
        return {
            "api_key": self.COHERE_API_KEY,
            "embed_model": self.COHERE_EMBED_MODEL,
            "rerank_model": self.COHERE_RERANK_MODEL,
            "llm_model": self.COHERE_LLM_MODEL,
            "max_tokens": self.COHERE_MAX_TOKENS,
            "temperature": self.COHERE_TEMPERATURE,
            "embedding_dim": self.EMBEDDING_DIM,
            "rerank_top_k": self.RERANK_TOP_K,
            "rerank_candidates": self.RERANK_CANDIDATES,
        }

    def validate_configuration(self) -> dict:
        issues = []
        warnings = []
        if self.RAG_ENGINE.lower() != "sat":
            issues.append("RAG_ENGINE debe ser sat")
        if self.SAT_AS_OF:
            try:
                from datetime import date

                if date.fromisoformat(self.SAT_AS_OF).isoformat() != self.SAT_AS_OF:
                    raise ValueError()
            except ValueError:
                issues.append("SAT_AS_OF debe tener formato YYYY-MM-DD")

        if not self.COHERE_API_KEY:
            issues.append("COHERE_API_KEY no está configurada")

        if self.is_production():
            if (
                len(self.ANONYMOUS_SESSION_SECRET.encode("utf-8")) < 32
                or _is_placeholder_secret(self.ANONYMOUS_SESSION_SECRET, _DEFAULT_ANON_SESSION_SECRET)
            ):
                issues.append(
                    "ANONYMOUS_SESSION_SECRET debe ser aleatorio y tener al menos 32 bytes en producción"
                )
            if (
                len(self.JWT_SECRET_KEY.encode("utf-8")) < 32
                or _is_placeholder_secret(self.JWT_SECRET_KEY, _DEFAULT_JWT_SECRET, _DEFAULT_SECRET_KEY)
            ):
                issues.append(
                    "JWT_SECRET_KEY (o SECRET_KEY) debe ser aleatorio y tener al menos 32 bytes en producción"
                )
            if (
                len(self.JWT_REFRESH_SECRET_KEY.encode("utf-8")) < 32
                or _is_placeholder_secret(self.JWT_REFRESH_SECRET_KEY, _DEFAULT_JWT_REFRESH_SECRET)
            ):
                issues.append(
                    "JWT_REFRESH_SECRET_KEY debe ser aleatorio y tener al menos 32 bytes en producción"
                )
            if not self.session_cookie_secure():
                issues.append("La cookie anónima debe usar Secure en producción")
            if "*" in self.CORS_ORIGINS or not self.CORS_ORIGINS:
                issues.append("CORS_ORIGINS debe enumerar orígenes explícitos en producción")
            if "*" in self.CORS_ALLOW_METHODS or "*" in self.CORS_ALLOW_HEADERS:
                issues.append("CORS methods/headers no pueden usar wildcard en producción")
            if self.RATE_LIMIT_ENABLED and self.RATE_LIMIT_STORAGE_URI == "memory://":
                issues.append("RATE_LIMIT_STORAGE_URI debe ser compartido entre workers en producción")
            if not self.SURREAL_URL or not self.SURREAL_PASSWORD:
                issues.append("SURREAL_URL y SURREAL_PASSWORD son obligatorios en producción")

        if self.ANONYMOUS_SESSION_COOKIE_SAMESITE not in {"lax", "strict", "none"}:
            issues.append("ANONYMOUS_SESSION_COOKIE_SAMESITE debe ser lax, strict o none")
        if self.ANONYMOUS_SESSION_COOKIE_SAMESITE == "none" and not self.session_cookie_secure():
            issues.append("SameSite=None requiere Secure")
        if self.ADMIN_ENDPOINTS_ENABLED and not self.ADMIN_API_KEY:
            issues.append("ADMIN_API_KEY es obligatoria cuando los endpoints admin están habilitados")

        if self.EMBEDDING_DIM != 1024:
            warnings.append(
                f"EMBEDDING_DIM es {self.EMBEDDING_DIM}, se esperan 1024 para {self.COHERE_EMBED_MODEL}"
            )

        return {
            "valid": len(issues) == 0,
            "issues": issues,
            "warnings": warnings,
            "configuration_summary": {
                "app_name": self.APP_NAME,
                "version": self.APP_VERSION,
                "llm_provider": "cohere",
                "llm_model": self.COHERE_LLM_MODEL,
                "embed_model": self.COHERE_EMBED_MODEL,
            },
        }


settings = Settings()

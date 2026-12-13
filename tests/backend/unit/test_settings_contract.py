"""Configuración validada sin depender de .env local ni crear directorios al importar."""

from pathlib import Path
import pytest
from config.settings import Settings, _BACKEND_ENV_FILE


def test_default_app_identity_is_branch_not_invented_release():
    assert Settings.model_fields["APP_VERSION"].default == "v8"


def test_backend_env_file_resolves_inside_backend_directory():
    assert _BACKEND_ENV_FILE.name == ".env"
    assert _BACKEND_ENV_FILE.parent.name == "backend"


def configured(**overrides):
    values = dict(
        _env_file=None,
        COHERE_API_KEY="synthetic",
        ENVIRONMENT="production",
        DEBUG=False,
        SECRET_KEY="s" * 32,
        ANONYMOUS_SESSION_SECRET="x" * 32,
        SURREAL_PASSWORD="synthetic-password",
        CORS_ORIGINS=["https://example.invalid"],
        CORS_ALLOW_METHODS=["GET", "POST"],
        CORS_ALLOW_HEADERS=["Content-Type"],
        RATE_LIMIT_STORAGE_URI="redis://example.invalid:6379",
        ADMIN_ENDPOINTS_ENABLED=False,
        ANONYMOUS_SESSION_COOKIE_SAMESITE="lax",
        EMBEDDING_DIM=1024,
    )
    values.update(overrides)
    return Settings(**values)


@pytest.mark.parametrize(
    "overrides, expected",
    [
        ({"ANONYMOUS_SESSION_SECRET": "short"}, "ANONYMOUS_SESSION_SECRET"),
        ({"SECRET_KEY": "your-secret-key-change-in-production"}, "JWT_SECRET_KEY"),
        ({"SECRET_KEY": "your_secret_key_change_in_production"}, "JWT_SECRET_KEY"),
        ({"SECRET_KEY": "replace-with-a-random-jwt-secret-value"}, "JWT_SECRET_KEY"),
        ({"SECRET_KEY": "short"}, "JWT_SECRET_KEY"),
        ({"CORS_ORIGINS": ["*"]}, "CORS_ORIGINS"),
        ({"CORS_ALLOW_METHODS": ["*"]}, "CORS methods/headers"),
        ({"RATE_LIMIT_STORAGE_URI": "memory://"}, "RATE_LIMIT_STORAGE_URI"),
        ({"ADMIN_ENDPOINTS_ENABLED": True, "ADMIN_API_KEY": None}, "ADMIN_API_KEY"),
        ({"ANONYMOUS_SESSION_COOKIE_SAMESITE": "invalid"}, "SAMESITE"),
        ({"COHERE_API_KEY": ""}, "COHERE_API_KEY"),
    ],
)
def test_production_rejects_insecure_or_incomplete_settings(overrides, expected):
    result = configured(**overrides).validate_configuration()
    assert result["valid"] is False
    assert any(expected in issue for issue in result["issues"])


def test_production_derives_distinct_jwt_keys_from_secret_key():
    settings = configured()
    assert settings.validate_configuration()["valid"] is True
    assert settings.JWT_SECRET_KEY == "s" * 32
    assert settings.JWT_REFRESH_SECRET_KEY != settings.JWT_SECRET_KEY
    assert len(settings.JWT_REFRESH_SECRET_KEY) >= 32
    assert settings.session_cookie_secure() is True
    assert settings.docs_enabled() is False
    explicit = configured(API_DOCS_ENABLED=True)
    assert explicit.docs_enabled() is True


def test_env_file_overrides_defaults_and_process_env_overrides_env_file(tmp_path: Path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "SURREAL_URL=ws://10.0.0.5:8000/rpc\nCACHE_MAX_SIZE=256\n",
        encoding="utf-8",
    )
    monkeypatch.delenv("SURREAL_URL", raising=False)
    monkeypatch.setenv("CACHE_MAX_SIZE", "64")

    loaded = Settings(_env_file=env_file)
    assert loaded.SURREAL_URL == "ws://10.0.0.5:8000/rpc"
    assert loaded.CACHE_MAX_SIZE == 64


def test_development_samesite_none_requires_explicit_secure_cookie():
    settings = configured(
        ENVIRONMENT="development",
        ANONYMOUS_SESSION_COOKIE_SAMESITE="none",
        ANONYMOUS_SESSION_COOKIE_SECURE=False,
    )
    assert settings.docs_enabled() is True
    assert any(
        "SameSite=None" in issue
        for issue in settings.validate_configuration()["issues"]
    )
    assert (
        configured(
            ENVIRONMENT="development",
            ANONYMOUS_SESSION_COOKIE_SAMESITE="none",
            ANONYMOUS_SESSION_COOKIE_SECURE=True,
        ).validate_configuration()["valid"]
        is True
    )


def test_provider_config_exports_and_embedding_warning_match_settings():
    settings = configured(EMBEDDING_DIM=512)
    assert settings.get_cohere_config()["llm_model"] == settings.COHERE_LLM_MODEL
    result = settings.validate_configuration()
    assert result["valid"] is True
    assert any("512" in warning for warning in result["warnings"])

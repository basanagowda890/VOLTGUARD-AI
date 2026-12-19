from fastapi.testclient import TestClient
import pytest

from app.core.config import Settings
from app.integrations.supabase import ConnectionCheckResult, parse_postgres_dsn
from app.main import app


client = TestClient(app)


def test_root_endpoint() -> None:
    response = client.get("/")
    assert response.status_code == 200
    body = response.json()
    assert body["health"] == "/api/health"
    assert body["docs"] == "/docs"


def test_health_endpoint_ok() -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert "supabase_configured" in body
    assert "database_configured" in body


def test_supabase_health_when_unconfigured(monkeypatch) -> None:
    from app.core.config import get_settings

    empty_settings = Settings(
        supabase_url="",
        supabase_publishable_key="",
        supabase_secret_key="",
        supabase_db_url="",
    )
    app.dependency_overrides[get_settings] = lambda: empty_settings
    try:
        response = client.get("/api/health/supabase")
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "not_configured"
        assert body["supabase_api"]["status"] == "not_configured"
        assert body["postgres_db"]["status"] == "not_configured"
    finally:
        app.dependency_overrides.clear()


def test_supabase_health_when_mocked_connected(monkeypatch) -> None:
    from app.core.config import get_settings
    from app.services import health_service

    configured_settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_db_url="postgresql://user:pass@localhost:5432/postgres",
    )
    app.dependency_overrides[get_settings] = lambda: configured_settings
    monkeypatch.setattr(
        health_service,
        "check_supabase_api_health",
        lambda _s: ConnectionCheckResult(
            configured=True,
            connected=True,
            status="connected",
            detail="Supabase project gateway reachable.",
        ),
    )
    monkeypatch.setattr(
        health_service,
        "check_postgres_health",
        lambda _s: ConnectionCheckResult(
            configured=True,
            connected=True,
            status="connected",
            detail="PostgreSQL connection verified (SELECT 1).",
        ),
    )
    try:
        response = client.get("/api/health/supabase")
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "ok"
        assert body["supabase_api"]["connected"] is True
        assert body["postgres_db"]["connected"] is True
    finally:
        app.dependency_overrides.clear()


def test_database_health_when_unconfigured() -> None:
    from app.core.config import get_settings

    empty_settings = Settings(
        supabase_url="",
        supabase_publishable_key="",
        supabase_secret_key="",
        supabase_db_url="",
    )
    app.dependency_overrides[get_settings] = lambda: empty_settings
    try:
        response = client.get("/api/health/database")
        assert response.status_code == 503
        assert "not configured" in response.json()["detail"].lower()
    finally:
        app.dependency_overrides.clear()


def test_database_health_when_connection_fails(monkeypatch) -> None:
    from app.core.config import get_settings
    from app.services import health_service

    configured_settings = Settings(
        supabase_db_url="postgresql://user:secret_password@localhost:5432/postgres",
    )
    app.dependency_overrides[get_settings] = lambda: configured_settings
    monkeypatch.setattr(
        health_service,
        "check_postgres_health",
        lambda _s: ConnectionCheckResult(
            configured=True,
            connected=False,
            status="error",
            detail="PostgreSQL connection failed (OperationalError).",
        ),
    )
    try:
        response = client.get("/api/health/database")
        assert response.status_code == 503
        body = response.json()
        assert "secret_password" not in body["detail"]
        assert "OperationalError" in body["detail"]
    finally:
        app.dependency_overrides.clear()


def test_database_health_when_connected(monkeypatch) -> None:
    from app.core.config import get_settings
    from app.services import health_service

    configured_settings = Settings(
        supabase_db_url="postgresql://user:secret_password@localhost:5432/postgres",
    )
    app.dependency_overrides[get_settings] = lambda: configured_settings
    monkeypatch.setattr(
        health_service,
        "check_postgres_health",
        lambda _s: ConnectionCheckResult(
            configured=True,
            connected=True,
            status="connected",
            detail="PostgreSQL connection verified (SELECT 1).",
        ),
    )
    try:
        response = client.get("/api/health/database")
        assert response.status_code == 200
        assert response.json() == {
            "status": "success",
            "database": "connected",
            "provider": "Supabase PostgreSQL",
        }
    finally:
        app.dependency_overrides.clear()


def test_parse_postgres_dsn_supports_schemes_and_special_passwords() -> None:
    parsed = parse_postgres_dsn(
        "postgres://postgres.projref:pa%40ss%23123@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres"
    )
    assert parsed.scheme == "postgres"
    assert parsed.username == "postgres.projref"
    assert parsed.password == "pa@ss#123"
    assert parsed.hostname == "aws-0-ap-northeast-1.pooler.supabase.com"
    assert parsed.port == 5432
    assert parsed.dbname == "postgres"
    assert parsed.sslmode == "require"

    unencoded_at = parse_postgres_dsn(
        "postgresql://postgres.projref:p@ssword@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?sslmode=verify-full"
    )
    assert unencoded_at.password == "p@ssword"
    assert unencoded_at.port == 6543
    assert unencoded_at.sslmode == "verify-full"


def test_parse_postgres_dsn_rejects_invalid_strings() -> None:
    with pytest.raises(ValueError):
        parse_postgres_dsn("your_database_connection_string")
    with pytest.raises(ValueError):
        parse_postgres_dsn("mysql://user:pass@localhost:3306/db")


@pytest.mark.parametrize(
    "origin",
    ["http://localhost:5173", "http://127.0.0.1:5173"],
)
def test_cors_allows_frontend_origins_and_options_preflight(origin: str) -> None:
    preflight = client.options(
        "/api/health",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization,Content-Type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == origin
    assert "GET" in (preflight.headers.get("access-control-allow-methods") or "")

    response = client.get("/api/health", headers={"Origin": origin})
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == origin

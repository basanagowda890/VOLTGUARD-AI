from datetime import datetime, timezone
from fastapi import HTTPException, status
from app.core.config import Settings
from app.integrations.supabase import check_postgres_health, check_supabase_api_health
from app.schemas.health import (
    DatabaseHealthResponse,
    DependencyStatus,
    HealthResponse,
    SupabaseHealthResponse,
)


def get_health_status(settings: Settings) -> HealthResponse:
    """Return core FastAPI service readiness and configuration flags."""
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        environment=settings.app_env,
        version=settings.app_version,
        timestamp=datetime.now(timezone.utc),
        supabase_configured=settings.is_supabase_configured,
        database_configured=settings.is_database_configured,
    )


def get_supabase_health_status(settings: Settings) -> SupabaseHealthResponse:
    """Inspect live Supabase API gateway and PostgreSQL connectivity."""
    api_check = check_supabase_api_health(settings)
    db_check = check_postgres_health(settings)

    if not api_check.configured and not db_check.configured:
        overall = "not_configured"
    elif api_check.connected and db_check.connected:
        overall = "ok"
    else:
        overall = "degraded"

    return SupabaseHealthResponse(
        status=overall,
        timestamp=datetime.now(timezone.utc),
        supabase_api=DependencyStatus(**api_check.__dict__),
        postgres_db=DependencyStatus(**db_check.__dict__),
    )


def get_database_health_status(settings: Settings) -> DatabaseHealthResponse:
    """Verify live Supabase PostgreSQL connectivity via psycopg SELECT 1."""
    db_check = check_postgres_health(settings)
    if not db_check.configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase PostgreSQL is not configured (SUPABASE_DB_URL missing).",
        )
    if not db_check.connected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=db_check.detail,
        )
    return DatabaseHealthResponse(
        status="success",
        database="connected",
        provider="Supabase PostgreSQL",
    )

from fastapi import APIRouter, Depends
from app.core.config import Settings, get_settings
from app.schemas.health import (
    DatabaseHealthResponse,
    HealthResponse,
    SupabaseHealthResponse,
)
from app.services.health_service import (
    get_database_health_status,
    get_health_status,
    get_supabase_health_status,
)

router = APIRouter(prefix="/health", tags=["Health"])


@router.get(
    "",
    response_model=HealthResponse,
    summary="Service Health Check",
    description="Verify FastAPI backend availability and Supabase environment configuration status.",
)
def read_health(settings: Settings = Depends(get_settings)) -> HealthResponse:
    return get_health_status(settings)


@router.get(
    "/supabase",
    response_model=SupabaseHealthResponse,
    summary="Supabase & PostgreSQL Connectivity Check",
    description="Check live reachability of the Supabase Auth/REST gateway and PostgreSQL database.",
)
def read_supabase_health(settings: Settings = Depends(get_settings)) -> SupabaseHealthResponse:
    return get_supabase_health_status(settings)


@router.get(
    "/database",
    response_model=DatabaseHealthResponse,
    summary="PostgreSQL Database Health Check",
    description="Execute SELECT 1 against Supabase PostgreSQL using psycopg and SUPABASE_DB_URL.",
)
def read_database_health(settings: Settings = Depends(get_settings)) -> DatabaseHealthResponse:
    return get_database_health_status(settings)

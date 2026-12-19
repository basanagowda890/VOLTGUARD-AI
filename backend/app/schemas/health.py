from datetime import datetime
from typing import Literal
from pydantic import BaseModel


class DependencyStatus(BaseModel):
    configured: bool
    connected: bool
    status: str
    detail: str


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    environment: str
    version: str
    timestamp: datetime
    supabase_configured: bool
    database_configured: bool


class SupabaseHealthResponse(BaseModel):
    status: Literal["ok", "not_configured", "degraded"]
    timestamp: datetime
    supabase_api: DependencyStatus
    postgres_db: DependencyStatus


class DatabaseHealthResponse(BaseModel):
    status: Literal["success"]
    database: Literal["connected"]
    provider: str

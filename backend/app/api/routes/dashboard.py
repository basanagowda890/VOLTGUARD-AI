from typing import Any
from fastapi import APIRouter, Depends, Query

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile
from app.repositories.analytics_repository import AnalyticsRepository
from app.schemas.profile import ProfileResponse

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])
_repo = AnalyticsRepository()


@router.get("/summary", summary="Real-time PostgreSQL KPI summary for Dashboard")
def get_dashboard_summary(
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return _repo.get_dashboard_summary(settings=settings)


@router.get("/consumption-trends", summary="Dataset-level consumption trends and recent executions")
def get_dashboard_consumption_trends(
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return _repo.get_dashboard_analytics(settings=settings)


@router.get("/recent-activity", summary="Recent dataset, detection, and investigation timeline")
def get_dashboard_recent_activity(
    limit: int = Query(default=12, ge=1, le=50),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    items = _repo.get_recent_activity(limit=limit, settings=settings)
    return {"items": items}


@router.get("/overview", summary="Combined dashboard summary, analytics charts, and recent activity")
def get_dashboard_overview(
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    summary = _repo.get_dashboard_summary(settings=settings)
    analytics = _repo.get_dashboard_analytics(settings=settings)
    activity = _repo.get_recent_activity(limit=12, settings=settings)
    return {
        "summary": summary,
        **analytics,
        "recent_activity": activity,
    }

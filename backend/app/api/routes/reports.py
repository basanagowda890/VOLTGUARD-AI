from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, status

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile, require_roles
from app.schemas.domain import GenerateReportRequest
from app.schemas.profile import ProfileResponse
from app.services.report_service import ReportService

router = APIRouter(prefix="/reports", tags=["Reports"])
_report_service = ReportService()


@router.get("", summary="List generated reports persisted in PostgreSQL")
def list_reports(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    items = _report_service.list_reports(limit=limit, offset=offset, settings=settings)
    return {"items": items, "total": len(items)}


@router.post(
    "/generate",
    status_code=status.HTTP_201_CREATED,
    summary="Generate and store a CSV or PDF report in private Supabase Storage",
)
def generate_report(
    payload: GenerateReportRequest,
    acting_user: ProfileResponse = Depends(require_roles("admin", "analyst", "investigator")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return _report_service.generate_report(
        payload=payload,
        acting_user=acting_user,
        settings=settings,
    )


@router.get("/{report_id}/download", summary="Download a generated CSV or PDF report")
def download_report(
    report_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> Response:
    raw, filename, media_type = _report_service.download_report(report_id=report_id, settings=settings)
    return Response(
        content=raw,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )

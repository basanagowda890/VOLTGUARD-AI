from typing import Any, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile, require_roles
from app.repositories.workflow_repository import WorkflowRepository
from app.schemas.domain import (
    CreateInvestigationNoteRequest,
    CreateInvestigationRequest,
    UpdateInvestigationRequest,
)
from app.schemas.profile import ProfileResponse

router = APIRouter(prefix="/investigations", tags=["Investigations"])
_workflow_repo = WorkflowRepository()


@router.get("", summary="List investigation cases with filters and pagination")
def list_investigations(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    priority: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=30, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    items, total = _workflow_repo.list_investigations(
        status_filter=status_filter,
        priority=priority,
        search=search,
        limit=limit,
        offset=offset,
        settings=settings,
    )
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    summary="Open a new investigation for a suspicious detection result",
)
def create_investigation(
    payload: CreateInvestigationRequest,
    _user: ProfileResponse = Depends(require_roles("admin", "analyst", "investigator")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        return _workflow_repo.create_investigation(
            detection_result_id=payload.detection_result_id,
            assigned_to=payload.assigned_to,
            priority=payload.priority,
            findings=payload.findings,
            settings=settings,
        )
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/{investigation_id}", summary="Get investigation details and audit notes")
def get_investigation(
    investigation_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    inv = _workflow_repo.get_investigation_detail(investigation_id, settings=settings)
    if inv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Investigation not found.")
    return inv


@router.patch(
    "/{investigation_id}",
    summary="Update investigation status, priority, assignee, findings, or conclusion",
)
def update_investigation(
    investigation_id: UUID,
    payload: UpdateInvestigationRequest,
    _user: ProfileResponse = Depends(require_roles("admin", "analyst", "investigator")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    update_assignee = "assigned_to" in payload.model_fields_set
    updated = _workflow_repo.update_investigation(
        investigation_id=investigation_id,
        status=payload.status,
        priority=payload.priority,
        assigned_to=payload.assigned_to,
        update_assignee=update_assignee,
        findings=payload.findings,
        conclusion=payload.conclusion,
        settings=settings,
    )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Investigation not found.")
    return updated


@router.post(
    "/{investigation_id}/notes",
    status_code=status.HTTP_201_CREATED,
    summary="Add an authenticated investigator audit note",
)
def add_investigation_note(
    investigation_id: UUID,
    payload: CreateInvestigationNoteRequest,
    acting_user: ProfileResponse = Depends(require_roles("admin", "analyst", "investigator")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        return _workflow_repo.add_investigation_note(
            investigation_id=investigation_id,
            user_id=acting_user.id,
            note=payload.note,
            settings=settings,
        )
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

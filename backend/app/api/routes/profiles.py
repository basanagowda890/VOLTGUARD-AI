from uuid import UUID
from fastapi import APIRouter, Depends, Query

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile, require_roles
from app.schemas.domain import AssigneeOptionResponse
from app.schemas.profile import (
    AdminRoleUpdateRequest,
    ProfileResponse,
    ProfileUpdateRequest,
)
from app.services.profile_service import ProfileService

router = APIRouter(prefix="/profiles", tags=["Profiles"])
_profile_service = ProfileService()


@router.get(
    "/me",
    response_model=ProfileResponse,
    summary="Retrieve current user profile",
)
def get_my_profile(
    profile: ProfileResponse = Depends(require_authenticated_profile),
) -> ProfileResponse:
    return profile


@router.patch(
    "/me",
    response_model=ProfileResponse,
    summary="Update current user profile",
    description="Update full_name or avatar_url for the authenticated user. Role and active status cannot be modified here.",
)
def update_my_profile(
    payload: ProfileUpdateRequest,
    profile: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> ProfileResponse:
    return _profile_service.update_own_profile(profile, payload, settings)


@router.get(
    "/assignees",
    response_model=list[AssigneeOptionResponse],
    summary="List eligible operators for investigation assignment",
)
def list_assignees(
    _user: ProfileResponse = Depends(require_roles("admin", "analyst", "investigator")),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, object]]:
    return _profile_service.list_assignees(settings=settings)


@router.get(
    "",
    response_model=list[ProfileResponse],
    summary="List all user profiles (Admin only)",
)
def list_profiles(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    _admin: ProfileResponse = Depends(require_roles("admin")),
    settings: Settings = Depends(get_settings),
) -> list[ProfileResponse]:
    return _profile_service.list_profiles(limit=limit, offset=offset, settings=settings)


@router.patch(
    "/{profile_id}/role",
    response_model=ProfileResponse,
    summary="Update user role or status (Admin only)",
)
def update_profile_role(
    profile_id: UUID,
    payload: AdminRoleUpdateRequest,
    acting_admin: ProfileResponse = Depends(require_roles("admin")),
    settings: Settings = Depends(get_settings),
) -> ProfileResponse:
    return _profile_service.admin_update_role(acting_admin, profile_id, payload, settings)

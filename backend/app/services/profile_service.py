from uuid import UUID
from fastapi import HTTPException, status

from app.core.config import Settings
from app.repositories.profile_repository import ProfileRepository
from app.schemas.profile import (
    AdminRoleUpdateRequest,
    ProfileResponse,
    ProfileUpdateRequest,
)


class ProfileService:
    """Application logic for user profile retrieval, self-updates, and admin RBAC management."""

    def __init__(self, profile_repo: ProfileRepository | None = None) -> None:
        self._profile_repo = profile_repo or ProfileRepository()

    def update_own_profile(
        self,
        acting_profile: ProfileResponse,
        payload: ProfileUpdateRequest,
        settings: Settings,
    ) -> ProfileResponse:
        update_avatar = "avatar_url" in payload.model_fields_set
        updated = self._profile_repo.update_self_profile(
            user_id=acting_profile.id,
            full_name=payload.full_name,
            avatar_url=payload.avatar_url,
            update_avatar=update_avatar,
            settings=settings,
        )
        if updated is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User profile not found.",
            )
        return updated

    def list_profiles(
        self,
        limit: int,
        offset: int,
        settings: Settings,
    ) -> list[ProfileResponse]:
        return self._profile_repo.list_profiles(limit=limit, offset=offset, settings=settings)

    def list_assignees(self, settings: Settings) -> list[dict[str, object]]:
        return self._profile_repo.list_assignees(settings=settings)

    def admin_update_role(
        self,
        acting_admin: ProfileResponse,
        target_profile_id: UUID,
        payload: AdminRoleUpdateRequest,
        settings: Settings,
    ) -> ProfileResponse:
        target = self._profile_repo.get_by_id(target_profile_id, settings=settings)
        if target is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Target user profile not found.",
            )

        removing_admin = (
            target.role == "admin"
            and target.is_active
            and (payload.role != "admin" or payload.is_active is False)
        )
        if removing_admin:
            if target.id == acting_admin.id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Administrators cannot revoke or deactivate their own admin privileges.",
                )
            if self._profile_repo.count_active_admins(settings=settings) <= 1:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot remove the last active administrator account.",
                )

        updated = self._profile_repo.admin_update_role_and_status(
            target_user_id=target_profile_id,
            role=payload.role,
            is_active=payload.is_active,
            settings=settings,
        )
        if updated is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Target user profile not found.",
            )
        return updated

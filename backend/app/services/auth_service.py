import httpx
from fastapi import HTTPException, status

from app.core.config import Settings
from app.core.logging import logger
from app.integrations.supabase import get_supabase_client
from app.repositories.profile_repository import ProfileRepository
from app.schemas.auth import (
    AuthSessionResponse,
    ForgotPasswordRequest,
    LoginRequest,
    MessageResponse,
    RegisterRequest,
)


class AuthService:
    """Handles Supabase Auth operations and duplicate-safe profile synchronization."""

    def __init__(self, profile_repo: ProfileRepository | None = None) -> None:
        self._profile_repo = profile_repo or ProfileRepository()

    def register(self, payload: RegisterRequest, settings: Settings) -> AuthSessionResponse:
        client = get_supabase_client(settings)
        if client is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Supabase Auth is not configured on the backend.",
            )

        try:
            auth_response = client.auth.sign_up(
                {
                    "email": payload.email,
                    "password": payload.password,
                    "options": {
                        "data": {
                            "full_name": payload.full_name,
                        }
                    },
                }
            )
        except Exception as exc:
            err_msg = str(exc)
            lower = err_msg.lower()
            logger.warning("Supabase signup rejected for %s: %s", payload.email, type(exc).__name__)
            if "already registered" in lower or "already exists" in lower or "user already" in lower:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this email address already exists.",
                ) from exc
            if "rate limit" in lower or "too many" in lower:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many signup attempts. Please wait a moment and try again.",
                ) from exc
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=err_msg or "Unable to register user with Supabase Auth.",
            ) from exc

        supa_user = getattr(auth_response, "user", None)
        supa_session = getattr(auth_response, "session", None)
        if supa_user is None or not getattr(supa_user, "id", None):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Supabase Auth did not return a valid user record.",
            )

        # Supabase returns an obfuscated user with empty identities when email already exists and confirmation is enabled.
        identities = getattr(supa_user, "identities", None)
        if identities is not None and len(identities) == 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email address already exists.",
            )

        profile = self._profile_repo.ensure_profile(
            user_id=str(supa_user.id),
            email=getattr(supa_user, "email", None) or payload.email,
            full_name=payload.full_name,
            settings=settings,
        )

        if supa_session and getattr(supa_session, "access_token", None):
            return AuthSessionResponse(
                access_token=supa_session.access_token,
                refresh_token=getattr(supa_session, "refresh_token", None),
                expires_in=getattr(supa_session, "expires_in", None),
                requires_email_confirmation=False,
                message="Account created and signed in with viewer role.",
                user=profile,
            )

        return AuthSessionResponse(
            access_token=None,
            refresh_token=None,
            expires_in=None,
            requires_email_confirmation=True,
            message="Account created with viewer role. Please verify your email address before signing in.",
            user=profile,
        )

    def login(self, payload: LoginRequest, settings: Settings) -> AuthSessionResponse:
        client = get_supabase_client(settings)
        if client is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Supabase Auth is not configured on the backend.",
            )

        try:
            auth_response = client.auth.sign_in_with_password(
                {
                    "email": payload.email,
                    "password": payload.password,
                }
            )
        except Exception as exc:
            err_msg = str(exc)
            lower = err_msg.lower()
            logger.warning("Supabase login failed for %s: %s", payload.email, type(exc).__name__)
            if "email not confirmed" in lower:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Email address not confirmed. Check your inbox for the verification link.",
                ) from exc
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc

        supa_user = getattr(auth_response, "user", None)
        supa_session = getattr(auth_response, "session", None)
        if not supa_user or not supa_session or not getattr(supa_session, "access_token", None):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication did not yield an active session.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        user_meta = getattr(supa_user, "user_metadata", None) or {}
        profile = self._profile_repo.ensure_profile(
            user_id=str(supa_user.id),
            email=getattr(supa_user, "email", None) or payload.email,
            full_name=user_meta.get("full_name") if isinstance(user_meta, dict) else None,
            settings=settings,
        )

        if not profile.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This user account has been deactivated by an administrator.",
            )

        return AuthSessionResponse(
            access_token=supa_session.access_token,
            refresh_token=getattr(supa_session, "refresh_token", None),
            expires_in=getattr(supa_session, "expires_in", None),
            requires_email_confirmation=False,
            message="Signed in successfully via Supabase Auth.",
            user=profile,
        )

    def logout(self, access_token: str, settings: Settings) -> MessageResponse:
        if not settings.is_supabase_configured:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Supabase Auth is not configured on the backend.",
            )

        logout_url = f"{settings.supabase_url.rstrip('/')}/auth/v1/logout"
        headers = {
            "apikey": settings.supabase_publishable_key,
            "Authorization": f"Bearer {access_token}",
        }
        try:
            with httpx.Client(timeout=5.0) as http_client:
                resp = http_client.post(logout_url, headers=headers)
            if resp.status_code >= 500:
                logger.warning("Supabase logout upstream returned %s", resp.status_code)
        except Exception as exc:
            logger.warning("Supabase logout request failed: %s", type(exc).__name__)

        return MessageResponse(message="Signed out successfully.")

    def request_password_reset(
        self,
        payload: ForgotPasswordRequest,
        settings: Settings,
    ) -> MessageResponse:
        client = get_supabase_client(settings)
        if client is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Supabase Auth is not configured on the backend.",
            )

        redirect_origin = settings.cors_origins[0] if settings.cors_origins else "http://localhost:5173"
        try:
            client.auth.reset_password_for_email(
                payload.email,
                {"redirect_to": f"{redirect_origin}/login"},
            )
        except Exception as exc:
            logger.warning("Supabase password reset failed: %s", type(exc).__name__)
            # Neutral response avoids account enumeration; rate-limit errors still propagate cleanly if needed.
            if "rate limit" in str(exc).lower():
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many password reset requests. Please try again later.",
                ) from exc

        return MessageResponse(
            message=f"If an account exists for {payload.email}, password recovery instructions have been dispatched via Supabase Auth.",
        )

from fastapi import APIRouter, Depends, status

from app.core.config import Settings, get_settings
from app.core.security import (
    AuthenticatedUser,
    require_authenticated_profile,
    verify_supabase_jwt,
)
from app.schemas.auth import (
    AuthSessionResponse,
    ForgotPasswordRequest,
    LoginRequest,
    MessageResponse,
    RegisterRequest,
)
from app.schemas.profile import ProfileResponse
from app.services.auth_service import AuthService

router = APIRouter(prefix="/auth", tags=["Authentication"])
_auth_service = AuthService()


@router.post(
    "/register",
    response_model=AuthSessionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new user account",
    description="Create a Supabase Auth account and idempotent viewer profile in public.profiles.",
)
def register(
    payload: RegisterRequest,
    settings: Settings = Depends(get_settings),
) -> AuthSessionResponse:
    return _auth_service.register(payload, settings)


@router.post(
    "/login",
    response_model=AuthSessionResponse,
    summary="Sign in with email and password",
    description="Authenticate against Supabase Auth and return verified JWT tokens with user profile.",
)
def login(
    payload: LoginRequest,
    settings: Settings = Depends(get_settings),
) -> AuthSessionResponse:
    return _auth_service.login(payload, settings)


@router.post(
    "/logout",
    response_model=MessageResponse,
    summary="Sign out current user session",
    description="Invalidate the active Supabase Auth session associated with the verified bearer token.",
)
def logout(
    current_user: AuthenticatedUser = Depends(verify_supabase_jwt),
    settings: Settings = Depends(get_settings),
) -> MessageResponse:
    return _auth_service.logout(current_user.raw_token, settings)


@router.post(
    "/forgot-password",
    response_model=MessageResponse,
    summary="Request password recovery email",
    description="Trigger Supabase Auth password reset email delivery.",
)
def forgot_password(
    payload: ForgotPasswordRequest,
    settings: Settings = Depends(get_settings),
) -> MessageResponse:
    return _auth_service.request_password_reset(payload, settings)


@router.get(
    "/me",
    response_model=ProfileResponse,
    summary="Get current authenticated user profile",
    description="Verify the Supabase JWT bearer token and return the authenticated user's profile.",
)
def get_me(
    profile: ProfileResponse = Depends(require_authenticated_profile),
) -> ProfileResponse:
    return profile

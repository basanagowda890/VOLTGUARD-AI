from dataclasses import dataclass
from functools import lru_cache
from typing import Callable, Optional
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from jwt import PyJWKClient

from app.core.config import Settings, get_settings
from app.repositories.profile_repository import ProfileRepository
from app.schemas.profile import ProfileResponse

bearer_scheme = HTTPBearer(auto_error=False)
_profile_repo = ProfileRepository()


@dataclass(frozen=True)
class AuthenticatedUser:
    user_id: str
    email: Optional[str]
    role: str
    full_name: Optional[str]
    raw_token: str


@lru_cache(maxsize=4)
def _get_jwk_client(jwks_url: str) -> PyJWKClient:
    return PyJWKClient(jwks_url, cache_keys=True, lifespan=300)


def decode_supabase_jwt(token: str, settings: Settings) -> dict:
    """
    Verify signature, expiration, audience, issuer, and subject of a Supabase Auth JWT.
    Never accepts unsigned JWTs (alg='none') or symmetric arbitrary secrets.
    """
    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    alg = str(header.get("alg", "")).upper()
    if alg not in {"RS256", "ES256"}:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unsupported or insecure JWT signing algorithm.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    base_url = settings.supabase_url.rstrip("/")
    jwks_url = f"{base_url}/auth/v1/.well-known/jwks.json"
    expected_issuer = f"{base_url}/auth/v1"

    try:
        jwk_client = _get_jwk_client(jwks_url)
        signing_key = jwk_client.get_signing_key_from_jwt(token)
        payload = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256", "ES256"],
            audience="authenticated",
            issuer=expected_issuer,
            leeway=30,
            options={"require": ["sub", "exp", "aud"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token has expired.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if not payload.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token missing subject claim.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return payload


def verify_supabase_jwt(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """FastAPI dependency validating a Supabase Auth bearer token."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer access token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not settings.is_supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase Auth is not configured on the backend.",
        )

    token = credentials.credentials.strip()
    payload = decode_supabase_jwt(token, settings)
    user_meta = payload.get("user_metadata") if isinstance(payload.get("user_metadata"), dict) else {}

    return AuthenticatedUser(
        user_id=str(payload["sub"]),
        email=payload.get("email"),
        role=str(payload.get("role", "authenticated")),
        full_name=user_meta.get("full_name"),
        raw_token=token,
    )


def require_authenticated_profile(
    current_user: AuthenticatedUser = Depends(verify_supabase_jwt),
    settings: Settings = Depends(get_settings),
) -> ProfileResponse:
    """
    Resolve the authenticated user's PostgreSQL profile from the verified JWT subject.
    Never trusts user IDs supplied in request payloads.
    """
    profile = _profile_repo.get_by_id(current_user.user_id, settings=settings)
    if profile is None:
        if not current_user.email:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="User profile does not exist and token lacks email claim.",
            )
        profile = _profile_repo.ensure_profile(
            user_id=current_user.user_id,
            email=current_user.email,
            full_name=current_user.full_name,
            settings=settings,
        )

    if not profile.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This user account has been deactivated by an administrator.",
        )

    return profile


def require_roles(*allowed_roles: str) -> Callable[..., ProfileResponse]:
    """Dependency factory enforcing RBAC using the database role in public.profiles."""

    def _dependency(
        profile: ProfileResponse = Depends(require_authenticated_profile),
    ) -> ProfileResponse:
        if profile.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Insufficient permissions. Required role: {', '.join(allowed_roles)}.",
            )
        return profile

    return _dependency

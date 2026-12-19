from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
import jwt
import psycopg
import pytest

from app.core.config import Settings, get_settings
from app.core import security
from app.integrations.supabase import get_postgres_connection, get_supabase_service_client
from app.main import app
from app.repositories.profile_repository import ProfileRepository

client = TestClient(app)

REQUIRED_TABLES = [
    "profiles",
    "datasets",
    "dataset_columns",
    "consumers",
    "consumer_locations",
    "detection_runs",
    "detection_results",
    "early_warnings",
    "model_versions",
    "model_evaluations",
    "investigations",
    "investigation_notes",
    "generated_reports",
]


def _make_es256_keypair():
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_key = private_key.public_key()
    return private_key, public_key


def _make_profile_ns(user_id: str, email: str, role: str = "viewer", is_active: bool = True):
    now = datetime.now(timezone.utc)
    return {
        "id": user_id,
        "full_name": "Test Operator",
        "email": email,
        "avatar_url": None,
        "role": role,
        "is_active": is_active,
        "created_at": now,
        "updated_at": now,
    }


def test_phase2_schema_tables_rls_triggers_and_buckets() -> None:
    settings = get_settings()
    if not settings.is_database_configured:
        pytest.skip("SUPABASE_DB_URL is not configured.")

    with get_postgres_connection(settings) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = 'public';
                """
            )
            existing_tables = {row[0] for row in cur.fetchall()}
            for table in REQUIRED_TABLES:
                assert table in existing_tables, f"Missing table: {table}"

            cur.execute(
                """
                SELECT tablename, rowsecurity
                FROM pg_tables
                WHERE schemaname = 'public' AND tablename = ANY(%s);
                """,
                (REQUIRED_TABLES,),
            )
            rls_map = dict(cur.fetchall())
            for table in REQUIRED_TABLES:
                assert rls_map.get(table) is True, f"RLS not enabled on {table}"

            cur.execute(
                """
                SELECT constraint_name
                FROM information_schema.table_constraints
                WHERE table_schema = 'public'
                  AND constraint_type = 'UNIQUE';
                """
            )
            unique_constraints = {row[0] for row in cur.fetchall()}
            assert "uq_consumers_dataset_consumer_number" in unique_constraints
            assert "uq_detection_results_run_consumer" in unique_constraints
            assert "uq_model_versions_name_version" in unique_constraints

            cur.execute(
                """
                SELECT trigger_name
                FROM information_schema.triggers
                WHERE trigger_schema IN ('public', 'auth');
                """
            )
            triggers = {row[0] for row in cur.fetchall()}
            assert "on_auth_user_created" in triggers
            assert "trg_profiles_prevent_role_escalation" in triggers

            cur.execute("SELECT id, public FROM storage.buckets WHERE id IN ('datasets', 'reports');")
            buckets = dict(cur.fetchall())
            assert buckets.get("datasets") is False
            assert buckets.get("reports") is False


def test_unauthorized_access_rejected() -> None:
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/profiles/me").status_code == 401
    assert client.patch("/api/profiles/me", json={"full_name": "No Token"}).status_code == 401
    assert client.get("/api/profiles").status_code == 401


def test_unsigned_and_expired_jwt_rejected(monkeypatch) -> None:
    private_key, public_key = _make_es256_keypair()
    test_settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_db_url="postgresql://user:pass@localhost:5432/postgres",
    )
    app.dependency_overrides[get_settings] = lambda: test_settings

    class DummyJWKClient:
        def get_signing_key_from_jwt(self, _token: str):
            return SimpleNamespace(key=public_key)

    monkeypatch.setattr(security, "_get_jwk_client", lambda _url: DummyJWKClient())

    try:
        # 1. Unsigned alg=none JWT must be rejected
        unsigned_token = jwt.encode(
            {
                "sub": str(uuid4()),
                "aud": "authenticated",
                "iss": "https://example.supabase.co/auth/v1",
                "exp": int((datetime.now(timezone.utc) + timedelta(minutes=10)).timestamp()),
            },
            key="",
            algorithm="none",
        )
        res_unsigned = client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {unsigned_token}"},
        )
        assert res_unsigned.status_code == 401

        # 2. Expired ES256 JWT must be rejected
        expired_token = jwt.encode(
            {
                "sub": str(uuid4()),
                "aud": "authenticated",
                "iss": "https://example.supabase.co/auth/v1",
                "exp": int((datetime.now(timezone.utc) - timedelta(minutes=5)).timestamp()),
            },
            key=private_key,
            algorithm="ES256",
        )
        res_expired = client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {expired_token}"},
        )
        assert res_expired.status_code == 401
    finally:
        app.dependency_overrides.clear()


def test_valid_jwt_verification_and_rbac_enforcement(monkeypatch) -> None:
    private_key, public_key = _make_es256_keypair()
    viewer_id = str(uuid4())
    admin_id = str(uuid4())

    test_settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_db_url="postgresql://user:pass@localhost:5432/postgres",
    )
    app.dependency_overrides[get_settings] = lambda: test_settings

    class DummyJWKClient:
        def get_signing_key_from_jwt(self, _token: str):
            return SimpleNamespace(key=public_key)

    profiles_store = {
        viewer_id: _make_profile_ns(viewer_id, "viewer@example.com", role="viewer"),
        admin_id: _make_profile_ns(admin_id, "admin@example.com", role="admin"),
    }

    monkeypatch.setattr(security, "_get_jwk_client", lambda _url: DummyJWKClient())
    monkeypatch.setattr(
        security._profile_repo,
        "get_by_id",
        lambda uid, settings=None: security.ProfileResponse.model_validate(profiles_store[str(uid)])
        if str(uid) in profiles_store
        else None,
    )

    from app.api.routes import profiles as profiles_route

    monkeypatch.setattr(
        profiles_route._profile_service._profile_repo,
        "list_profiles",
        lambda limit=100, offset=0, settings=None: [
            security.ProfileResponse.model_validate(p) for p in profiles_store.values()
        ],
    )

    def make_token(sub: str, email: str) -> str:
        return jwt.encode(
            {
                "sub": sub,
                "email": email,
                "aud": "authenticated",
                "iss": "https://example.supabase.co/auth/v1",
                "exp": int((datetime.now(timezone.utc) + timedelta(minutes=15)).timestamp()),
            },
            key=private_key,
            algorithm="ES256",
        )

    try:
        viewer_token = make_token(viewer_id, "viewer@example.com")
        admin_token = make_token(admin_id, "admin@example.com")

        # Viewer can fetch own /api/auth/me
        me_resp = client.get("/api/auth/me", headers={"Authorization": f"Bearer {viewer_token}"})
        assert me_resp.status_code == 200
        assert me_resp.json()["id"] == viewer_id
        assert me_resp.json()["role"] == "viewer"

        # Viewer cannot self-escalate via PATCH /api/profiles/me (extra="forbid" rejects role field)
        esc_resp = client.patch(
            "/api/profiles/me",
            headers={"Authorization": f"Bearer {viewer_token}"},
            json={"full_name": "Viewer", "role": "admin"},
        )
        assert esc_resp.status_code == 422

        # Viewer cannot list all profiles or change roles
        assert (
            client.get("/api/profiles", headers={"Authorization": f"Bearer {viewer_token}"}).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/profiles/{viewer_id}/role",
                headers={"Authorization": f"Bearer {viewer_token}"},
                json={"role": "admin"},
            ).status_code
            == 403
        )

        # Admin can access GET /api/profiles
        admin_list = client.get("/api/profiles", headers={"Authorization": f"Bearer {admin_token}"})
        assert admin_list.status_code == 200
        assert len(admin_list.json()) == 2
    finally:
        app.dependency_overrides.clear()


def test_live_supabase_auth_duplicate_profile_and_rls() -> None:
    """
    End-to-end test against the real Supabase Auth + PostgreSQL + RLS instance using a
    disposable test user that is deleted in the finally block.
    """
    settings = get_settings()
    service_client = get_supabase_service_client(settings)
    if service_client is None or not settings.is_database_configured:
        pytest.skip("Supabase secret key or database URL is not configured.")

    unique_suffix = uuid4().hex[:10]
    test_email = f"vg_phase2_test_{unique_suffix}@example.com"
    test_password = f"VoltGuard#{unique_suffix}9A"
    created_user_id: str | None = None

    try:
        # 1. Create a confirmed disposable user via Supabase Admin API (tests trigger + profile creation)
        created = service_client.auth.admin.create_user(
            {
                "email": test_email,
                "password": test_password,
                "email_confirm": True,
                "user_metadata": {
                    "full_name": "Phase2 Test User",
                    "role": "admin",  # Attempt privilege escalation in metadata -> trigger MUST force 'viewer'
                },
            }
        )
        created_user_id = str(created.user.id)

        # 2. Duplicate-safe idempotent ensure_profile call
        repo = ProfileRepository()
        profile_first = repo.ensure_profile(
            user_id=created_user_id,
            email=test_email,
            full_name="Phase2 Test User",
            settings=settings,
        )
        profile_second = repo.ensure_profile(
            user_id=created_user_id,
            email=test_email,
            full_name="Duplicate Attempt",
            settings=settings,
        )
        assert profile_first.id == profile_second.id
        assert profile_first.role == "viewer"  # Metadata 'admin' was ignored!

        # 3. Invalid login rejected with 401
        bad_login = client.post(
            "/api/auth/login",
            json={"email": test_email, "password": "WrongPassword123!"},
        )
        assert bad_login.status_code == 401

        # 4. Valid login succeeds and returns real Supabase JWT + profile
        good_login = client.post(
            "/api/auth/login",
            json={"email": test_email, "password": test_password},
        )
        assert good_login.status_code == 200
        login_body = good_login.json()
        access_token = login_body["access_token"]
        assert access_token
        assert login_body["user"]["id"] == created_user_id
        assert login_body["user"]["role"] == "viewer"

        # 5. Authenticated /api/auth/me returns profile using verified JWT subject
        me_res = client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        assert me_res.status_code == 200
        assert me_res.json()["email"] == test_email

        # 6. Profile self-update persists to PostgreSQL
        patch_res = client.patch(
            "/api/profiles/me",
            headers={"Authorization": f"Bearer {access_token}"},
            json={"full_name": "Phase2 Updated Name"},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["full_name"] == "Phase2 Updated Name"

        # 7. Real PostgreSQL RLS verification using anon and authenticated roles + JWT claims
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                # Simulate anon user: cannot read profiles (revoked table privileges + RLS)
                cur.execute("BEGIN;")
                cur.execute("SET LOCAL ROLE anon;")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    cur.execute("SELECT count(*) FROM public.profiles;")
                cur.execute("ROLLBACK;")

                # Simulate authenticated viewer: can read own profile, cannot escalate role, cannot upload dataset
                cur.execute("BEGIN;")
                cur.execute("SET LOCAL ROLE authenticated;")
                cur.execute(
                    "SELECT set_config('request.jwt.claims', %s, true);",
                    (f'{{"sub": "{created_user_id}", "role": "authenticated"}}',),
                )
                cur.execute("SELECT role FROM public.profiles WHERE id = %s::uuid;", (created_user_id,))
                row = cur.fetchone()
                assert row is not None and row[0] == "viewer"

                with pytest.raises(psycopg.Error):
                    cur.execute(
                        "UPDATE public.profiles SET role = 'admin' WHERE id = %s::uuid;",
                        (created_user_id,),
                    )
                cur.execute("ROLLBACK;")

                cur.execute("BEGIN;")
                cur.execute("SET LOCAL ROLE authenticated;")
                cur.execute(
                    "SELECT set_config('request.jwt.claims', %s, true);",
                    (f'{{"sub": "{created_user_id}", "role": "authenticated"}}',),
                )
                with pytest.raises(psycopg.Error):
                    cur.execute(
                        """
                        INSERT INTO public.datasets (name, original_filename, storage_path, file_size, uploaded_by)
                        VALUES ('Unauthorized', 'bad.csv', 'datasets/bad.csv', 100, %s::uuid);
                        """,
                        (created_user_id,),
                    )
                cur.execute("ROLLBACK;")

        # 8. Logout invalidates session cleanly
        logout_res = client.post(
            "/api/auth/logout",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        assert logout_res.status_code == 200
    finally:
        if created_user_id is not None:
            try:
                service_client.auth.admin.delete_user(created_user_id)
            except Exception:
                pass

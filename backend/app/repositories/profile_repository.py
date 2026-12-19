from typing import Optional
from uuid import UUID
from psycopg.rows import dict_row

from app.core.config import Settings
from app.integrations.supabase import get_postgres_connection
from app.schemas.profile import ProfileResponse, ProfileRole


class ProfileRepository:
    """PostgreSQL repository for public.profiles with idempotent creation and strict role protection."""

    def get_by_id(self, user_id: str | UUID, settings: Optional[Settings] = None) -> Optional[ProfileResponse]:
        query = """
            SELECT id, full_name, email, avatar_url, role, is_active, created_at, updated_at
            FROM public.profiles
            WHERE id = %s::uuid
            LIMIT 1;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query, (str(user_id),))
                row = cur.fetchone()
        return ProfileResponse.model_validate(row) if row else None

    def ensure_profile(
        self,
        user_id: str | UUID,
        email: str,
        full_name: Optional[str] = None,
        avatar_url: Optional[str] = None,
        settings: Optional[Settings] = None,
    ) -> ProfileResponse:
        """
        Idempotently ensure a profile row exists for an authenticated auth.users user.
        Never creates duplicate rows and always assigns default role 'viewer' on creation.
        """
        resolved_name = (full_name or "").strip() or email.split("@", 1)[0]
        insert_sql = """
            INSERT INTO public.profiles (id, full_name, email, avatar_url, role, is_active)
            VALUES (%s::uuid, %s, %s, %s, 'viewer', TRUE)
            ON CONFLICT (id) DO NOTHING;
        """
        select_sql = """
            SELECT id, full_name, email, avatar_url, role, is_active, created_at, updated_at
            FROM public.profiles
            WHERE id = %s::uuid
            LIMIT 1;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(insert_sql, (str(user_id), resolved_name, email.lower().strip(), avatar_url))
                cur.execute(select_sql, (str(user_id),))
                row = cur.fetchone()
            conn.commit()
        if not row:
            raise RuntimeError("Failed to create or load user profile.")
        return ProfileResponse.model_validate(row)

    def update_self_profile(
        self,
        user_id: str | UUID,
        full_name: Optional[str],
        avatar_url: Optional[str],
        update_avatar: bool = False,
        settings: Optional[Settings] = None,
    ) -> Optional[ProfileResponse]:
        """Update only user-editable profile fields (full_name, avatar_url). Never alters role or is_active."""
        assignments: list[str] = []
        params: list[object] = []

        if full_name is not None:
            assignments.append("full_name = %s")
            params.append(full_name)
        if update_avatar:
            assignments.append("avatar_url = %s")
            params.append(avatar_url)

        if not assignments:
            return self.get_by_id(user_id, settings=settings)

        params.append(str(user_id))
        sql = f"""
            UPDATE public.profiles
            SET {", ".join(assignments)}
            WHERE id = %s::uuid
            RETURNING id, full_name, email, avatar_url, role, is_active, created_at, updated_at;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, tuple(params))
                row = cur.fetchone()
            conn.commit()
        return ProfileResponse.model_validate(row) if row else None

    def list_profiles(
        self,
        limit: int = 100,
        offset: int = 0,
        settings: Optional[Settings] = None,
    ) -> list[ProfileResponse]:
        sql = """
            SELECT id, full_name, email, avatar_url, role, is_active, created_at, updated_at
            FROM public.profiles
            ORDER BY created_at DESC
            LIMIT %s OFFSET %s;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, (limit, offset))
                rows = cur.fetchall()
        return [ProfileResponse.model_validate(row) for row in rows]

    def admin_update_role_and_status(
        self,
        target_user_id: str | UUID,
        role: ProfileRole,
        is_active: Optional[bool] = None,
        settings: Optional[Settings] = None,
    ) -> Optional[ProfileResponse]:
        if is_active is None:
            sql = """
                UPDATE public.profiles
                SET role = %s
                WHERE id = %s::uuid
                RETURNING id, full_name, email, avatar_url, role, is_active, created_at, updated_at;
            """
            params: tuple[object, ...] = (role, str(target_user_id))
        else:
            sql = """
                UPDATE public.profiles
                SET role = %s, is_active = %s
                WHERE id = %s::uuid
                RETURNING id, full_name, email, avatar_url, role, is_active, created_at, updated_at;
            """
            params = (role, is_active, str(target_user_id))

        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, params)
                row = cur.fetchone()
            conn.commit()
        return ProfileResponse.model_validate(row) if row else None

    def count_active_admins(self, settings: Optional[Settings] = None) -> int:
        sql = """
            SELECT COUNT(*) AS cnt
            FROM public.profiles
            WHERE role = 'admin' AND is_active = TRUE;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
                row = cur.fetchone()
        return int(row[0]) if row else 0

    def list_assignees(self, settings: Optional[Settings] = None) -> list[dict[str, object]]:
        sql = """
            SELECT id, full_name, role
            FROM public.profiles
            WHERE is_active = TRUE AND role IN ('admin', 'analyst', 'investigator')
            ORDER BY full_name ASC;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql)
                return [dict(row) for row in cur.fetchall()]

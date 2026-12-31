import json
from typing import Any, Optional
from uuid import UUID
from psycopg.rows import dict_row

from app.core.config import Settings
from app.integrations.supabase import get_postgres_connection


class AnalyticsRepository:
    """Read/write PostgreSQL repository for dashboard, consumer analytics, and genuine consumer locations."""

    def get_dashboard_summary(self, settings: Optional[Settings] = None) -> dict[str, Any]:
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    SELECT
                        (SELECT COUNT(*) FROM public.datasets) AS total_datasets,
                        (SELECT COUNT(*) FROM public.datasets WHERE status = 'completed') AS completed_datasets,
                        (SELECT COUNT(*) FROM public.consumers) AS total_consumers,
                        (SELECT COUNT(*) FROM public.detection_runs WHERE status = 'completed') AS total_detection_runs,
                        (SELECT COUNT(*) FROM public.detection_results WHERE warning_status IN ('open', 'acknowledged', 'escalated')) AS active_early_warnings,
                        (SELECT COUNT(*) FROM public.investigations WHERE status IN ('pending', 'in_progress')) AS open_investigations;
                    """
                )
                counts = dict(cur.fetchone() or {})

                cur.execute(
                    """
                    WITH latest_runs AS (
                        SELECT DISTINCT ON (dataset_id) id
                        FROM public.detection_runs
                        WHERE status = 'completed'
                        ORDER BY dataset_id, completed_at DESC NULLS LAST, created_at DESC
                    )
                    SELECT
                        COUNT(*) FILTER (WHERE dr.predicted_label = 'normal') AS normal_records,
                        COUNT(*) FILTER (WHERE dr.predicted_label = 'suspicious_requires_review') AS suspicious_records,
                        COUNT(*) FILTER (WHERE dr.risk_level = 'low') AS low_risk,
                        COUNT(*) FILTER (WHERE dr.risk_level = 'medium') AS medium_risk,
                        COUNT(*) FILTER (WHERE dr.risk_level = 'high') AS high_risk,
                        COUNT(*) FILTER (WHERE dr.risk_level = 'critical') AS critical_risk,
                        COUNT(*) AS total_analysed_consumers
                    FROM public.detection_results dr
                    JOIN latest_runs lr ON lr.id = dr.detection_run_id;
                    """
                )
                risk_counts = dict(cur.fetchone() or {})

        return {
            **counts,
            **risk_counts,
        }

    def get_dashboard_analytics(self, settings: Optional[Settings] = None) -> dict[str, Any]:
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    SELECT id, name, original_filename, status, total_consumers, total_records, file_size, uploaded_at
                    FROM public.datasets
                    ORDER BY uploaded_at DESC
                    LIMIT 6;
                    """
                )
                recent_datasets = [dict(r) for r in cur.fetchall()]

                cur.execute(
                    """
                    SELECT dr.id, dr.dataset_id, d.name AS dataset_name, dr.algorithm, dr.status,
                           dr.total_consumers, dr.suspicious_consumers, dr.execution_time::float8,
                           dr.started_at, dr.completed_at, dr.created_at
                    FROM public.detection_runs dr
                    JOIN public.datasets d ON d.id = dr.dataset_id
                    ORDER BY dr.created_at DESC
                    LIMIT 8;
                    """
                )
                recent_runs = [dict(r) for r in cur.fetchall()]

                cur.execute(
                    """
                    SELECT d.id AS dataset_id, d.name AS dataset_name,
                           COUNT(c.id) AS consumer_count,
                           COALESCE(AVG(c.average_consumption), 0)::float8 AS avg_kwh,
                           COALESCE(MAX(c.maximum_consumption), 0)::float8 AS max_kwh,
                           COALESCE(MIN(c.minimum_consumption), 0)::float8 AS min_kwh
                    FROM public.datasets d
                    JOIN public.consumers c ON c.dataset_id = d.id
                    GROUP BY d.id, d.name, d.uploaded_at
                    HAVING COUNT(c.id) > 0
                    ORDER BY d.uploaded_at ASC
                    LIMIT 12;
                    """
                )
                consumption_by_dataset = [dict(r) for r in cur.fetchall()]

        return {
            "recent_datasets": recent_datasets,
            "recent_detection_runs": recent_runs,
            "consumption_by_dataset": consumption_by_dataset,
        }

    def get_recent_activity(self, limit: int = 12, settings: Optional[Settings] = None) -> list[dict[str, Any]]:
        with get_postgres_connection(settings) as conn:
            return self._fetch_recent_activity(conn, limit)

    @staticmethod
    def _fetch_recent_activity(conn: Any, limit: int = 12) -> list[dict[str, Any]]:
        sql = """
            SELECT * FROM (
                SELECT id::text AS id, 'Dataset' AS category,
                       'Dataset ' || status || ': ' || original_filename AS title,
                       name AS target, status, uploaded_at AS timestamp
                FROM public.datasets
                UNION ALL
                SELECT dr.id::text AS id, 'Detection' AS category,
                       'AI Detection (' || dr.algorithm || ') ' || dr.status AS title,
                       d.name AS target, dr.status, dr.created_at AS timestamp
                FROM public.detection_runs dr
                JOIN public.datasets d ON d.id = dr.dataset_id
                UNION ALL
                SELECT i.id::text AS id, 'Investigation' AS category,
                       'Investigation ' || i.status || ' (' || i.priority || ')' AS title,
                       c.consumer_number AS target, i.status, i.updated_at AS timestamp
                FROM public.investigations i
                JOIN public.consumers c ON c.id = i.consumer_id
            ) combined
            ORDER BY timestamp DESC
            LIMIT %s;
        """
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(sql, (limit,))
            return [dict(r) for r in cur.fetchall()]

    def get_dashboard_overview_bundle(self, limit: int = 12, settings: Optional[Settings] = None) -> dict[str, Any]:
        """Fetch summary, analytics, and activity over one PostgreSQL connection to minimize TLS roundtrips."""
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    SELECT
                        (SELECT COUNT(*) FROM public.datasets) AS total_datasets,
                        (SELECT COUNT(*) FROM public.datasets WHERE status = 'completed') AS completed_datasets,
                        (SELECT COUNT(*) FROM public.consumers) AS total_consumers,
                        (SELECT COUNT(*) FROM public.detection_runs WHERE status = 'completed') AS total_detection_runs,
                        (SELECT COUNT(*) FROM public.detection_results WHERE warning_status IN ('open', 'acknowledged', 'escalated')) AS active_early_warnings,
                        (SELECT COUNT(*) FROM public.investigations WHERE status IN ('pending', 'in_progress')) AS open_investigations;
                    """
                )
                counts = dict(cur.fetchone() or {})
                cur.execute(
                    """
                    WITH latest_runs AS (
                        SELECT DISTINCT ON (dataset_id) id
                        FROM public.detection_runs
                        WHERE status = 'completed'
                        ORDER BY dataset_id, completed_at DESC NULLS LAST, created_at DESC
                    )
                    SELECT
                        COUNT(*) FILTER (WHERE dr.predicted_label = 'normal') AS normal_records,
                        COUNT(*) FILTER (WHERE dr.predicted_label = 'suspicious_requires_review') AS suspicious_records,
                        COUNT(*) FILTER (WHERE dr.risk_level = 'low') AS low_risk,
                        COUNT(*) FILTER (WHERE dr.risk_level = 'medium') AS medium_risk,
                        COUNT(*) FILTER (WHERE dr.risk_level = 'high') AS high_risk,
                        COUNT(*) FILTER (WHERE dr.risk_level = 'critical') AS critical_risk,
                        COUNT(*) AS total_analysed_consumers
                    FROM public.detection_results dr
                    JOIN latest_runs lr ON lr.id = dr.detection_run_id;
                    """
                )
                risk_counts = dict(cur.fetchone() or {})
                cur.execute(
                    """
                    SELECT id, name, original_filename, status, total_consumers, total_records, file_size, uploaded_at
                    FROM public.datasets
                    ORDER BY uploaded_at DESC
                    LIMIT 6;
                    """
                )
                recent_datasets = [dict(r) for r in cur.fetchall()]
                cur.execute(
                    """
                    SELECT dr.id, dr.dataset_id, d.name AS dataset_name, dr.algorithm, dr.status,
                           dr.total_consumers, dr.suspicious_consumers, dr.execution_time::float8,
                           dr.started_at, dr.completed_at, dr.created_at
                    FROM public.detection_runs dr
                    JOIN public.datasets d ON d.id = dr.dataset_id
                    ORDER BY dr.created_at DESC
                    LIMIT 8;
                    """
                )
                recent_runs = [dict(r) for r in cur.fetchall()]
                cur.execute(
                    """
                    SELECT d.id AS dataset_id, d.name AS dataset_name,
                           COUNT(c.id) AS consumer_count,
                           COALESCE(AVG(c.average_consumption), 0)::float8 AS avg_kwh,
                           COALESCE(MAX(c.maximum_consumption), 0)::float8 AS max_kwh,
                           COALESCE(MIN(c.minimum_consumption), 0)::float8 AS min_kwh
                    FROM public.datasets d
                    JOIN public.consumers c ON c.dataset_id = d.id
                    GROUP BY d.id, d.name, d.uploaded_at
                    HAVING COUNT(c.id) > 0
                    ORDER BY d.uploaded_at ASC
                    LIMIT 12;
                    """
                )
                consumption_by_dataset = [dict(r) for r in cur.fetchall()]
            activity = self._fetch_recent_activity(conn, limit)
        return {
            "summary": {**counts, **risk_counts},
            "recent_datasets": recent_datasets,
            "recent_detection_runs": recent_runs,
            "consumption_by_dataset": consumption_by_dataset,
            "recent_activity": activity,
        }

    def list_consumers(
        self,
        *,
        limit: int = 25,
        offset: int = 0,
        search: Optional[str] = None,
        dataset_id: Optional[UUID] = None,
        risk_level: Optional[str] = None,
        predicted_label: Optional[str] = None,
        sort_by: str = "consumer_number",
        sort_dir: str = "asc",
        settings: Optional[Settings] = None,
    ) -> tuple[list[dict[str, Any]], int]:
        allowed_sort = {
            "consumer_number": "c.consumer_number",
            "average_consumption": "c.average_consumption",
            "total_consumption": "c.total_consumption",
            "anomaly_score": "lr.anomaly_score",
            "created_at": "c.created_at",
        }
        order_col = allowed_sort.get(sort_by, "c.consumer_number")
        order_dir = "DESC" if sort_dir.lower() == "desc" else "ASC"

        conditions = ["1=1"]
        params: list[object] = []

        if dataset_id:
            conditions.append("c.dataset_id = %s::uuid")
            params.append(str(dataset_id))
        if search and search.strip():
            conditions.append("(c.consumer_number ILIKE %s OR d.name ILIKE %s)")
            like = f"%{search.strip()}%"
            params.extend([like, like])
        if risk_level:
            conditions.append("lr.risk_level = %s")
            params.append(risk_level)
        if predicted_label:
            conditions.append("lr.predicted_label = %s")
            params.append(predicted_label)

        where_sql = " WHERE " + " AND ".join(conditions)
        cte_sql = """
            WITH latest_runs AS (
                SELECT DISTINCT ON (dataset_id) id, algorithm
                FROM public.detection_runs
                WHERE status = 'completed'
                ORDER BY dataset_id, completed_at DESC NULLS LAST, created_at DESC
            ),
            latest_res AS (
                SELECT
                    dr_res.id AS result_id,
                    dr_res.consumer_id,
                    dr_res.detection_run_id,
                    dr_res.anomaly_score::float8 AS anomaly_score,
                    dr_res.risk_level,
                    dr_res.predicted_label,
                    dr_res.investigation_status,
                    dr_res.created_at AS last_analysed,
                    lr_run.algorithm AS last_algorithm
                FROM public.detection_results dr_res
                JOIN latest_runs lr_run ON lr_run.id = dr_res.detection_run_id
            )
        """
        needs_res_in_count = bool(risk_level or predicted_label)
        if needs_res_in_count:
            count_sql = f"""
                {cte_sql}
                SELECT COUNT(*)
                FROM public.consumers c
                JOIN public.datasets d ON d.id = c.dataset_id
                LEFT JOIN latest_res lr ON lr.consumer_id = c.id
                {where_sql};
            """
        else:
            count_sql = f"""
                SELECT COUNT(*)
                FROM public.consumers c
                JOIN public.datasets d ON d.id = c.dataset_id
                {where_sql};
            """
        data_sql = f"""
            {cte_sql}
            SELECT c.id, c.dataset_id, d.name AS dataset_name, c.consumer_number, c.theft_flag,
                   c.total_consumption::float8, c.average_consumption::float8,
                   c.minimum_consumption::float8, c.maximum_consumption::float8,
                   c.missing_values_count, c.created_at, c.updated_at,
                   lr.result_id, lr.detection_run_id, lr.anomaly_score, lr.risk_level,
                   lr.predicted_label, lr.investigation_status, lr.last_analysed, lr.last_algorithm
            FROM public.consumers c
            JOIN public.datasets d ON d.id = c.dataset_id
            LEFT JOIN latest_res lr ON lr.consumer_id = c.id
            {where_sql}
            ORDER BY {order_col} {order_dir} NULLS LAST
            LIMIT %s OFFSET %s;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(count_sql, tuple(params))
                total = int(cur.fetchone()[0])
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(data_sql, tuple(params + [limit, offset]))
                items = [dict(r) for r in cur.fetchall()]
        return items, total

    def get_consumer_detail(
        self,
        consumer_id: UUID,
        settings: Optional[Settings] = None,
    ) -> Optional[dict[str, Any]]:
        consumer_sql = """
            SELECT c.id, c.dataset_id, d.name AS dataset_name, d.storage_path, c.consumer_number,
                   c.theft_flag, c.total_consumption::float8, c.average_consumption::float8,
                   c.minimum_consumption::float8, c.maximum_consumption::float8,
                   c.missing_values_count, c.created_at, c.updated_at,
                   c.latitude::float8, c.longitude::float8,
                   c.region, c.district, c.state,
                   c.location_source, c.verification_status, c.location_updated_at
            FROM public.consumers c
            JOIN public.datasets d ON d.id = c.dataset_id
            WHERE c.id = %s::uuid
            LIMIT 1;
        """
        history_sql = """
            SELECT res.id, res.detection_run_id, run.algorithm, res.anomaly_score::float8,
                   res.risk_level, res.predicted_label, res.explanation,
                   res.investigation_status, res.created_at
            FROM public.detection_results res
            JOIN public.detection_runs run ON run.id = res.detection_run_id
            WHERE res.consumer_id = %s::uuid
            ORDER BY res.created_at DESC
            LIMIT 25;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(consumer_sql, (str(consumer_id),))
                row = cur.fetchone()
                if not row:
                    return None
                consumer = dict(row)
                lat = consumer.pop("latitude", None)
                lon = consumer.pop("longitude", None)
                region = consumer.pop("region", None)
                district = consumer.pop("district", None)
                state = consumer.pop("state", None)
                loc_source = consumer.pop("location_source", None)
                ver_status = consumer.pop("verification_status", None)
                loc_updated = consumer.pop("location_updated_at", None)
                consumer["location"] = (
                    {
                        "id": consumer["id"],
                        "latitude": lat,
                        "longitude": lon,
                        "region": region,
                        "district": district,
                        "state": state,
                        "location_source": loc_source,
                        "verification_status": ver_status,
                        "created_at": loc_updated or consumer["updated_at"],
                    }
                    if lat is not None and lon is not None
                    else None
                )
                cur.execute(history_sql, (str(consumer_id),))
                consumer["detection_history"] = [dict(r) for r in cur.fetchall()]
        return consumer

    def list_geographic_consumers(
        self,
        *,
        risk_level: Optional[str] = None,
        region: Optional[str] = None,
        settings: Optional[Settings] = None,
    ) -> list[dict[str, Any]]:
        conditions = ["c.latitude IS NOT NULL", "c.longitude IS NOT NULL"]
        params: list[object] = []
        if risk_level:
            conditions.append("lr.risk_level = %s")
            params.append(risk_level)
        if region:
            conditions.append("c.region = %s")
            params.append(region)

        where_sql = " WHERE " + " AND ".join(conditions)
        sql = f"""
            WITH latest_runs AS (
                SELECT DISTINCT ON (dataset_id) id
                FROM public.detection_runs
                WHERE status = 'completed'
                ORDER BY dataset_id, completed_at DESC NULLS LAST, created_at DESC
            ),
            latest_res AS (
                SELECT
                    dr.consumer_id, dr.anomaly_score::float8, dr.risk_level, dr.predicted_label,
                    dr.investigation_status, dr.created_at
                FROM public.detection_results dr
                JOIN latest_runs lr_run ON lr_run.id = dr.detection_run_id
            )
            SELECT c.id AS location_id, c.id AS consumer_id, c.consumer_number, c.dataset_id,
                   c.average_consumption::float8, c.theft_flag,
                   c.latitude::float8, c.longitude::float8,
                   c.region, c.district, c.state,
                   c.location_source, c.verification_status,
                   COALESCE(c.location_updated_at, c.updated_at) AS created_at,
                   lr.anomaly_score, lr.risk_level, lr.predicted_label, lr.investigation_status
            FROM public.consumers c
            LEFT JOIN latest_res lr ON lr.consumer_id = c.id
            {where_sql}
            ORDER BY COALESCE(c.location_updated_at, c.updated_at) DESC;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, tuple(params))
                return [dict(r) for r in cur.fetchall()]

    def save_consumer_locations(
        self,
        mappings: list[dict[str, Any]],
        settings: Optional[Settings] = None,
    ) -> list[dict[str, Any]]:
        update_sql = """
            UPDATE public.consumers
            SET latitude = %s,
                longitude = %s,
                region = %s,
                district = %s,
                state = %s,
                location_source = %s,
                verification_status = %s,
                location_updated_at = timezone('utc', now())
            WHERE id = %s::uuid
            RETURNING id, id AS consumer_id, latitude::float8, longitude::float8,
                      region, district, state, location_source, verification_status,
                      location_updated_at AS created_at;
        """
        saved: list[dict[str, Any]] = []
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                for m in mappings:
                    cur.execute(
                        update_sql,
                        (
                            m["latitude"],
                            m["longitude"],
                            m.get("region"),
                            m.get("district"),
                            m.get("state"),
                            m.get("location_source", "manual_area_selection"),
                            m.get("verification_status", "unverified"),
                            str(m["consumer_id"]),
                        ),
                    )
                    row = cur.fetchone()
                    if row:
                        saved.append(dict(row))
            conn.commit()
        return saved

    def delete_consumer_location(self, location_id: UUID, settings: Optional[Settings] = None) -> bool:
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE public.consumers
                    SET latitude = NULL,
                        longitude = NULL,
                        region = NULL,
                        district = NULL,
                        state = NULL,
                        location_source = NULL,
                        verification_status = NULL,
                        location_updated_at = NULL,
                        location_metadata = '{}'::jsonb
                    WHERE (id = %s::uuid OR location_metadata->>'legacy_location_id' = %s)
                      AND latitude IS NOT NULL;
                    """,
                    (str(location_id), str(location_id)),
                )
                deleted = cur.rowcount > 0
            conn.commit()
        return deleted

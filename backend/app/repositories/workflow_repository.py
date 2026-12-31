import json
from datetime import datetime, timezone
from typing import Any, Optional
from uuid import UUID, uuid4
from psycopg.rows import dict_row

from app.core.config import Settings
from app.integrations.supabase import get_postgres_connection


class WorkflowRepository:
    """PostgreSQL repository for detection runs/results, ML models, early warnings, investigations, and reports."""

    # ------------------------------------------------------------------
    # Detection Runs, Results, Models & Early Warnings
    # ------------------------------------------------------------------

    def has_active_detection_run(
        self,
        *,
        dataset_id: UUID,
        algorithm: str,
        settings: Optional[Settings] = None,
    ) -> bool:
        expire_stale_sql = """
            UPDATE public.detection_runs
            SET status = 'failed',
                completed_at = timezone('utc', now()),
                error_details = COALESCE(
                    error_details,
                    'Automatically closed after exceeding 15-minute execution timeout.'
                )
            WHERE dataset_id = %s::uuid
              AND algorithm = %s
              AND status = 'running'
              AND started_at < timezone('utc', now()) - INTERVAL '15 minutes';
        """
        sql = """
            SELECT EXISTS(
                SELECT 1
                FROM public.detection_runs
                WHERE dataset_id = %s::uuid
                  AND algorithm = %s
                  AND status = 'running'
            );
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(expire_stale_sql, (str(dataset_id), algorithm))
                cur.execute(sql, (str(dataset_id), algorithm))
                active = bool(cur.fetchone()[0])
            conn.commit()
        return active

    def create_detection_run_started(
        self,
        *,
        dataset_id: UUID,
        algorithm: str,
        parameters: dict[str, Any],
        created_by: UUID,
        settings: Optional[Settings] = None,
    ) -> UUID:
        sql = """
            INSERT INTO public.detection_runs (
                dataset_id, algorithm, status, total_consumers, suspicious_consumers,
                started_at, created_by, parameters
            )
            VALUES (%s::uuid, %s, 'running', 0, 0, timezone('utc', now()), %s::uuid, %s::jsonb)
            RETURNING id;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(sql, (str(dataset_id), algorithm, str(created_by), json.dumps(parameters)))
                run_id = cur.fetchone()[0]
            conn.commit()
        return UUID(str(run_id))

    def mark_detection_run_failed(
        self,
        *,
        run_id: UUID,
        error_details: str,
        execution_time: float,
        settings: Optional[Settings] = None,
    ) -> None:
        sql = """
            UPDATE public.detection_runs
            SET status = 'failed',
                execution_time = %s,
                completed_at = timezone('utc', now()),
                error_details = %s
            WHERE id = %s::uuid;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(sql, (execution_time, error_details[:2000], str(run_id)))
            conn.commit()

    def get_next_model_version(self, model_name: str, settings: Optional[Settings] = None) -> str:
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT COUNT(*) FROM public.model_versions WHERE model_name = %s;",
                    (model_name,),
                )
                cnt = int(cur.fetchone()[0])
        return f"v{cnt + 1}.0"

    def get_model_version(
        self,
        model_version_id: UUID,
        settings: Optional[Settings] = None,
    ) -> Optional[dict[str, Any]]:
        sql = """
            SELECT id, model_name, algorithm, version, model_file_path,
                   training_dataset_id, is_active, is_supervised,
                   hyperparameters, feature_columns, created_at
            FROM public.model_versions
            WHERE id = %s::uuid
            LIMIT 1;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, (str(model_version_id),))
                row = cur.fetchone()
        return dict(row) if row else None

    @staticmethod
    def _batch_persist_results_and_warnings(
        cur: Any,
        *,
        run_id: UUID,
        dataset_id: UUID,
        algorithm: str,
        scored_results: list[dict[str, Any]],
        batch_size: int,
    ) -> tuple[int, int, int]:
        cur.execute(
            "SELECT id, consumer_number FROM public.consumers WHERE dataset_id = %s::uuid;",
            (str(dataset_id),),
        )
        cid_map = {str(r["consumer_number"]): str(r["id"]) for r in cur.fetchall()}

        res_cids: list[str] = []
        res_scores: list[float] = []
        res_risks: list[str] = []
        res_labels: list[str] = []
        res_expls: list[str] = []

        w_types: list[Optional[str]] = []
        w_sevs: list[Optional[str]] = []
        w_descs: list[Optional[str]] = []
        w_statuses: list[Optional[str]] = []

        suspicious_count = 0
        warning_count = 0
        run_id_str = str(run_id)

        for item in scored_results:
            c_uuid = cid_map.get(str(item["consumer_number"]))
            if not c_uuid:
                continue
            if item["predicted_label"] == "suspicious_requires_review":
                suspicious_count += 1
            res_cids.append(c_uuid)
            res_scores.append(float(item["anomaly_score"]))
            res_risks.append(str(item["risk_level"]))
            res_labels.append(str(item["predicted_label"]))
            res_expls.append(json.dumps(item["explanation"]))

            if item["risk_level"] in {"high", "critical"}:
                reasons = item["explanation"].get("reasons") or []
                desc = (
                    reasons[0]
                    if reasons
                    else "Elevated historical consumption anomaly requiring human verification."
                )
                w_types.append(f"{algorithm} ({item['risk_level']} risk)")
                w_sevs.append(str(item["risk_level"]))
                w_descs.append(str(desc))
                w_statuses.append("open")
                warning_count += 1
            else:
                w_types.append(None)
                w_sevs.append(None)
                w_descs.append(None)
                w_statuses.append(None)

        insert_res_sql = """
            INSERT INTO public.detection_results (
                detection_run_id, consumer_id, anomaly_score, risk_level,
                predicted_label, explanation, investigation_status,
                warning_type, warning_severity, warning_description,
                warning_status, warning_created_at
            )
            SELECT %s::uuid, cid, score, r_lvl, p_lbl, expl::jsonb, 'pending',
                   w_type, w_sev, w_desc, w_status,
                   CASE WHEN w_status IS NOT NULL THEN timezone('utc', now()) ELSE NULL END
            FROM unnest(
                %s::uuid[], %s::float8[], %s::text[], %s::text[], %s::text[],
                %s::text[], %s::text[], %s::text[], %s::text[]
            ) AS t(cid, score, r_lvl, p_lbl, expl, w_type, w_sev, w_desc, w_status)
            ON CONFLICT (detection_run_id, consumer_id) DO UPDATE
            SET anomaly_score = EXCLUDED.anomaly_score,
                risk_level = EXCLUDED.risk_level,
                predicted_label = EXCLUDED.predicted_label,
                explanation = EXCLUDED.explanation,
                warning_type = EXCLUDED.warning_type,
                warning_severity = EXCLUDED.warning_severity,
                warning_description = EXCLUDED.warning_description,
                warning_status = COALESCE(public.detection_results.warning_status, EXCLUDED.warning_status),
                warning_created_at = COALESCE(public.detection_results.warning_created_at, EXCLUDED.warning_created_at);
        """
        effective_batch = max(int(batch_size or 1000), 5000)
        for start in range(0, len(res_cids), effective_batch):
            end = start + effective_batch
            cur.execute(
                insert_res_sql,
                (
                    run_id_str,
                    res_cids[start:end],
                    res_scores[start:end],
                    res_risks[start:end],
                    res_labels[start:end],
                    res_expls[start:end],
                    w_types[start:end],
                    w_sevs[start:end],
                    w_descs[start:end],
                    w_statuses[start:end],
                ),
            )

        return len(res_cids), suspicious_count, warning_count

    def save_detection_artifacts_and_results(
        self,
        *,
        run_id: UUID,
        dataset_id: UUID,
        model_name: str,
        algorithm: str,
        is_supervised: bool,
        artifact_filename: str,
        hyperparameters: dict[str, Any],
        feature_names: list[str],
        metrics: Optional[dict[str, Any]],
        evaluation_details: dict[str, Any],
        scored_results: list[dict[str, Any]],
        execution_time: float,
        summary: dict[str, Any],
        version_str: Optional[str] = None,
        batch_size: int = 1000,
        settings: Optional[Settings] = None,
    ) -> dict[str, Any]:
        """
        Atomically register model_version with consolidated evaluation metrics,
        batch-insert detection_results (with embedded high/critical warning fields),
        and mark detection_run completed.
        """
        evaluated_at = datetime.now(timezone.utc)
        acc_val = metrics.get("accuracy") if metrics else None
        prec_val = metrics.get("precision") if metrics else None
        rec_val = metrics.get("recall") if metrics else None
        f1_val = metrics.get("f1_score") if metrics else None
        roc_val = metrics.get("roc_auc") if metrics else None
        cm_val = metrics.get("confusion_matrix", {}) if metrics else {}

        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                if not version_str:
                    cur.execute(
                        "SELECT COUNT(*) AS cnt FROM public.model_versions WHERE model_name = %s;",
                        (model_name,),
                    )
                    cnt = int(cur.fetchone()["cnt"])
                    version_str = f"v{cnt + 1}.0"

                cur.execute(
                    """
                    UPDATE public.model_versions
                    SET is_active = FALSE
                    WHERE algorithm = %s AND training_dataset_id = %s::uuid;
                    """,
                    (algorithm, str(dataset_id)),
                )
                model_version_id = uuid4()
                eval_entry = {
                    "id": str(model_version_id),
                    "accuracy": acc_val,
                    "precision": prec_val,
                    "recall": rec_val,
                    "f1_score": f1_val,
                    "roc_auc": roc_val,
                    "confusion_matrix": cm_val,
                    "evaluation_details": evaluation_details,
                    "evaluated_at": evaluated_at.isoformat(),
                }
                cur.execute(
                    """
                    INSERT INTO public.model_versions (
                        id, model_name, algorithm, version, model_file_path,
                        training_dataset_id, is_active, is_supervised,
                        hyperparameters, feature_columns,
                        accuracy, precision, recall, f1_score, roc_auc,
                        confusion_matrix, evaluation_details, evaluation_history, evaluated_at
                    )
                    VALUES (
                        %s::uuid, %s, %s, %s, %s,
                        %s::uuid, TRUE, %s,
                        %s::jsonb, %s::jsonb,
                        %s, %s, %s, %s, %s,
                        %s::jsonb, %s::jsonb, %s::jsonb, %s
                    )
                    RETURNING id;
                    """,
                    (
                        str(model_version_id),
                        model_name,
                        algorithm,
                        version_str,
                        artifact_filename,
                        str(dataset_id),
                        is_supervised,
                        json.dumps(hyperparameters),
                        json.dumps(feature_names),
                        acc_val,
                        prec_val,
                        rec_val,
                        f1_val,
                        roc_val,
                        json.dumps(cm_val),
                        json.dumps(evaluation_details),
                        json.dumps([eval_entry]),
                        evaluated_at,
                    ),
                )
                model_version_id = cur.fetchone()["id"]

                total_inserted, suspicious_count, warnings_cnt = self._batch_persist_results_and_warnings(
                    cur,
                    run_id=run_id,
                    dataset_id=dataset_id,
                    algorithm=algorithm,
                    scored_results=scored_results,
                    batch_size=batch_size,
                )

                cur.execute(
                    """
                    UPDATE public.detection_runs
                    SET model_version_id = %s::uuid,
                        status = 'completed',
                        total_consumers = %s,
                        suspicious_consumers = %s,
                        execution_time = %s,
                        completed_at = timezone('utc', now()),
                        summary = %s::jsonb,
                        error_details = NULL
                    WHERE id = %s::uuid
                    RETURNING id, dataset_id, model_version_id, algorithm, status,
                              total_consumers, suspicious_consumers, execution_time::float8,
                              started_at, completed_at, created_by, created_at,
                              parameters, summary, error_details;
                    """,
                    (
                        str(model_version_id),
                        total_inserted,
                        suspicious_count,
                        execution_time,
                        json.dumps(summary),
                        str(run_id),
                    ),
                )
                run_row = dict(cur.fetchone())
            conn.commit()
        return {
            **run_row,
            "model_version": version_str,
            "warnings_generated": warnings_cnt,
        }

    def save_inference_results_for_existing_model(
        self,
        *,
        run_id: UUID,
        dataset_id: UUID,
        model_version_id: UUID,
        model_version_str: str,
        algorithm: str,
        scored_results: list[dict[str, Any]],
        execution_time: float,
        summary: dict[str, Any],
        batch_size: int = 1000,
        settings: Optional[Settings] = None,
    ) -> dict[str, Any]:
        """Persist inference results reusing an existing trained model_version without retraining."""
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                total_inserted, suspicious_count, warnings_cnt = self._batch_persist_results_and_warnings(
                    cur,
                    run_id=run_id,
                    dataset_id=dataset_id,
                    algorithm=algorithm,
                    scored_results=scored_results,
                    batch_size=batch_size,
                )
                cur.execute(
                    """
                    UPDATE public.detection_runs
                    SET model_version_id = %s::uuid,
                        status = 'completed',
                        total_consumers = %s,
                        suspicious_consumers = %s,
                        execution_time = %s,
                        completed_at = timezone('utc', now()),
                        summary = %s::jsonb,
                        error_details = NULL
                    WHERE id = %s::uuid
                    RETURNING id, dataset_id, model_version_id, algorithm, status,
                              total_consumers, suspicious_consumers, execution_time::float8,
                              started_at, completed_at, created_by, created_at,
                              parameters, summary, error_details;
                    """,
                    (
                        str(model_version_id),
                        total_inserted,
                        suspicious_count,
                        execution_time,
                        json.dumps(summary),
                        str(run_id),
                    ),
                )
                run_row = dict(cur.fetchone())
            conn.commit()
        return {
            **run_row,
            "model_version": model_version_str,
            "warnings_generated": warnings_cnt,
        }

    def list_detection_runs(
        self,
        *,
        limit: int = 30,
        offset: int = 0,
        dataset_id: Optional[UUID] = None,
        settings: Optional[Settings] = None,
    ) -> tuple[list[dict[str, Any]], int]:
        where_sql = "WHERE dr.dataset_id = %s::uuid" if dataset_id else ""
        params: list[object] = [str(dataset_id)] if dataset_id else []

        count_sql = f"SELECT COUNT(*) FROM public.detection_runs dr {where_sql};"
        query_sql = f"""
            SELECT dr.id, dr.dataset_id, d.name AS dataset_name, dr.model_version_id,
                   mv.version AS model_version, mv.model_name,
                   dr.algorithm, dr.status, dr.total_consumers, dr.suspicious_consumers,
                   dr.execution_time::float8, dr.started_at, dr.completed_at,
                   dr.created_by, dr.created_at, dr.parameters, dr.summary, dr.error_details
            FROM public.detection_runs dr
            JOIN public.datasets d ON d.id = dr.dataset_id
            LEFT JOIN public.model_versions mv ON mv.id = dr.model_version_id
            {where_sql}
            ORDER BY dr.created_at DESC
            LIMIT %s OFFSET %s;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(count_sql, tuple(params))
                total = int(cur.fetchone()[0])
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query_sql, tuple(params + [limit, offset]))
                items = [dict(r) for r in cur.fetchall()]
        return items, total

    def get_detection_run(self, run_id: UUID, settings: Optional[Settings] = None) -> Optional[dict[str, Any]]:
        sql = """
            SELECT dr.id, dr.dataset_id, d.name AS dataset_name, dr.model_version_id,
                   mv.version AS model_version, mv.model_name,
                   dr.algorithm, dr.status, dr.total_consumers, dr.suspicious_consumers,
                   dr.execution_time::float8, dr.started_at, dr.completed_at,
                   dr.created_by, dr.created_at, dr.parameters, dr.summary, dr.error_details
            FROM public.detection_runs dr
            JOIN public.datasets d ON d.id = dr.dataset_id
            LEFT JOIN public.model_versions mv ON mv.id = dr.model_version_id
            WHERE dr.id = %s::uuid
            LIMIT 1;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, (str(run_id),))
                row = cur.fetchone()
        return dict(row) if row else None

    def list_detection_results(
        self,
        *,
        limit: int = 30,
        offset: int = 0,
        run_id: Optional[UUID] = None,
        dataset_id: Optional[UUID] = None,
        consumer_id: Optional[UUID] = None,
        risk_level: Optional[str] = None,
        predicted_label: Optional[str] = None,
        search: Optional[str] = None,
        settings: Optional[Settings] = None,
    ) -> tuple[list[dict[str, Any]], int]:
        conditions = ["1=1"]
        params: list[object] = []
        needs_run_join = False
        needs_consumer_join = False

        if run_id:
            conditions.append("res.detection_run_id = %s::uuid")
            params.append(str(run_id))
        elif not dataset_id and not consumer_id and not (search and search.strip()):
            # Avoid full-table sorting across every historical run when browsing top anomalies
            conditions.append(
                """res.detection_run_id = (
                    SELECT id FROM public.detection_runs
                    WHERE status = 'completed'
                    ORDER BY completed_at DESC NULLS LAST, created_at DESC
                    LIMIT 1
                )"""
            )

        if dataset_id:
            conditions.append("run.dataset_id = %s::uuid")
            params.append(str(dataset_id))
            needs_run_join = True
        if consumer_id:
            conditions.append("res.consumer_id = %s::uuid")
            params.append(str(consumer_id))
        if risk_level:
            conditions.append("res.risk_level = %s")
            params.append(risk_level)
        if predicted_label:
            conditions.append("res.predicted_label = %s")
            params.append(predicted_label)
        if search and search.strip():
            conditions.append("c.consumer_number ILIKE %s")
            params.append(f"%{search.strip()}%")
            needs_consumer_join = True

        where_sql = " WHERE " + " AND ".join(conditions)
        light_joins = ""
        if needs_run_join:
            light_joins += " JOIN public.detection_runs run ON run.id = res.detection_run_id"
        if needs_consumer_join:
            light_joins += " JOIN public.consumers c ON c.id = res.consumer_id"

        count_sql = f"""
            SELECT COUNT(*)
            FROM public.detection_results res
            {light_joins}
            {where_sql};
        """
        query_sql = f"""
            WITH paged_ids AS (
                SELECT res.id
                FROM public.detection_results res
                {light_joins}
                {where_sql}
                ORDER BY res.anomaly_score DESC, res.created_at DESC
                LIMIT %s OFFSET %s
            )
            SELECT res.id, res.detection_run_id, res.consumer_id,
                   c.consumer_number, run.dataset_id, d.name AS dataset_name,
                   run.algorithm, mv.version AS model_version,
                   c.average_consumption::float8, c.total_consumption::float8,
                   res.anomaly_score::float8, res.risk_level, res.predicted_label,
                   res.explanation, res.investigation_status, res.created_at
            FROM paged_ids p
            JOIN public.detection_results res ON res.id = p.id
            JOIN public.detection_runs run ON run.id = res.detection_run_id
            JOIN public.datasets d ON d.id = run.dataset_id
            JOIN public.consumers c ON c.id = res.consumer_id
            LEFT JOIN public.model_versions mv ON mv.id = run.model_version_id
            ORDER BY res.anomaly_score DESC, res.created_at DESC;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(count_sql, tuple(params))
                total = int(cur.fetchone()[0])
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query_sql, tuple(params + [limit, offset]))
                items = [dict(r) for r in cur.fetchall()]
        return items, total

    def get_detection_result(self, result_id: UUID, settings: Optional[Settings] = None) -> Optional[dict[str, Any]]:
        sql = """
            SELECT res.id, res.detection_run_id, res.consumer_id,
                   c.consumer_number, run.dataset_id, d.name AS dataset_name,
                   run.algorithm, mv.version AS model_version, mv.model_name,
                   c.average_consumption::float8, c.total_consumption::float8,
                   c.minimum_consumption::float8, c.maximum_consumption::float8,
                   c.missing_values_count,
                   res.anomaly_score::float8, res.risk_level, res.predicted_label,
                   res.explanation, res.investigation_status, res.created_at
            FROM public.detection_results res
            JOIN public.detection_runs run ON run.id = res.detection_run_id
            JOIN public.datasets d ON d.id = run.dataset_id
            JOIN public.consumers c ON c.id = res.consumer_id
            LEFT JOIN public.model_versions mv ON mv.id = run.model_version_id
            WHERE res.id = %s::uuid
            LIMIT 1;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, (str(result_id),))
                row = cur.fetchone()
        return dict(row) if row else None

    # ------------------------------------------------------------------
    # Early Warnings (consolidated into detection_results.warning_*)
    # ------------------------------------------------------------------

    def list_early_warnings(
        self,
        *,
        include_resolved: bool = False,
        severity: Optional[str] = None,
        status_filter: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
        settings: Optional[Settings] = None,
    ) -> tuple[list[dict[str, Any]], int]:
        norm_sev = (severity or "").strip().lower()

        if not include_resolved and norm_sev in {"normal", "low", "medium"} and not status_filter:
            # Allow inspecting Normal (low-risk) & Medium detections from the latest completed run
            # alongside formal High/Critical early warnings without inflating active alert counts.
            if norm_sev in {"normal", "low"}:
                row_filter = "dr.predicted_label = 'normal' AND dr.risk_level = 'low'"
                sev_expr = "'normal'::text"
                type_expr = "COALESCE(dr.warning_type, run.algorithm || ' (normal baseline)')"
                desc_expr = (
                    "COALESCE(dr.warning_description, dr.explanation->>'summary', "
                    "'Consumption pattern aligns with historical baseline norms.')"
                )
                status_expr = "'normal'::text"
            else:
                row_filter = "dr.risk_level = 'medium'"
                sev_expr = "'medium'::text"
                type_expr = "COALESCE(dr.warning_type, run.algorithm || ' (medium risk)')"
                desc_expr = (
                    "COALESCE(dr.warning_description, dr.explanation->>'summary', "
                    "'Moderate consumption variation under routine monitoring.')"
                )
                status_expr = "COALESCE(dr.warning_status, 'monitoring')"

            latest_run_cond = """
                dr.detection_run_id = (
                    SELECT id FROM public.detection_runs
                    WHERE status = 'completed'
                    ORDER BY completed_at DESC NULLS LAST, created_at DESC
                    LIMIT 1
                )
            """
            count_sql = f"""
                SELECT COUNT(*)
                FROM public.detection_results dr
                WHERE {latest_run_cond} AND {row_filter};
            """
            query_sql = f"""
                SELECT dr.id, dr.consumer_id, c.consumer_number, dr.detection_run_id,
                       run.algorithm, d.name AS dataset_name,
                       {type_expr} AS warning_type,
                       {sev_expr} AS severity,
                       {desc_expr} AS description,
                       {status_expr} AS status,
                       dr.created_at,
                       dr.warning_resolved_at AS resolved_at
                FROM public.detection_results dr
                JOIN public.consumers c ON c.id = dr.consumer_id
                JOIN public.detection_runs run ON run.id = dr.detection_run_id
                JOIN public.datasets d ON d.id = run.dataset_id
                WHERE {latest_run_cond} AND {row_filter}
                ORDER BY dr.anomaly_score DESC, dr.created_at DESC
                LIMIT %s OFFSET %s;
            """
            with get_postgres_connection(settings) as conn:
                with conn.cursor() as cur:
                    cur.execute(count_sql)
                    total = int(cur.fetchone()[0])
                with conn.cursor(row_factory=dict_row) as cur:
                    cur.execute(query_sql, (limit, offset))
                    items = [dict(r) for r in cur.fetchall()]
            return items, total

        conditions = ["dr.warning_status IS NOT NULL"]
        if include_resolved:
            conditions.append("dr.warning_status IN ('resolved', 'dismissed')")
        else:
            conditions.append("dr.warning_status NOT IN ('resolved', 'dismissed')")

        params: list[object] = []
        if norm_sev:
            conditions.append("dr.warning_severity = %s")
            params.append(norm_sev)
        if status_filter:
            conditions.append("dr.warning_status = %s")
            params.append(status_filter)

        where_sql = " WHERE " + " AND ".join(conditions)
        count_sql = f"SELECT COUNT(*) FROM public.detection_results dr {where_sql};"
        query_sql = f"""
            SELECT dr.id, dr.consumer_id, c.consumer_number, dr.detection_run_id,
                   run.algorithm, d.name AS dataset_name,
                   dr.warning_type, dr.warning_severity AS severity,
                   dr.warning_description AS description, dr.warning_status AS status,
                   COALESCE(dr.warning_created_at, dr.created_at) AS created_at,
                   dr.warning_resolved_at AS resolved_at
            FROM public.detection_results dr
            JOIN public.consumers c ON c.id = dr.consumer_id
            JOIN public.detection_runs run ON run.id = dr.detection_run_id
            JOIN public.datasets d ON d.id = run.dataset_id
            {where_sql}
            ORDER BY COALESCE(dr.warning_created_at, dr.created_at) DESC
            LIMIT %s OFFSET %s;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(count_sql, tuple(params))
                total = int(cur.fetchone()[0])
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query_sql, tuple(params + [limit, offset]))
                items = [dict(r) for r in cur.fetchall()]
        return items, total

    def update_early_warning(
        self,
        *,
        warning_id: UUID,
        status: str,
        settings: Optional[Settings] = None,
    ) -> Optional[dict[str, Any]]:
        resolved_expr = "timezone('utc', now())" if status in {"resolved", "dismissed"} else "NULL"
        sql = f"""
            UPDATE public.detection_results
            SET warning_status = %s,
                warning_resolved_at = {resolved_expr}
            WHERE id = %s::uuid AND warning_status IS NOT NULL
            RETURNING id, consumer_id, detection_run_id, warning_type,
                      warning_severity AS severity, warning_description AS description,
                      warning_status AS status,
                      COALESCE(warning_created_at, created_at) AS created_at,
                      warning_resolved_at AS resolved_at;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, (status, str(warning_id)))
                row = cur.fetchone()
            conn.commit()
        return dict(row) if row else None

    def get_early_warning_summary(self, settings: Optional[Settings] = None) -> dict[str, int]:
        sql = """
            SELECT
                COUNT(*) FILTER (WHERE warning_status NOT IN ('resolved', 'dismissed')) AS active_total,
                COUNT(*) FILTER (WHERE warning_status = 'open') AS open_count,
                COUNT(*) FILTER (WHERE warning_status = 'acknowledged') AS acknowledged_count,
                COUNT(*) FILTER (WHERE warning_status = 'escalated') AS escalated_count,
                COUNT(*) FILTER (WHERE warning_status IN ('resolved', 'dismissed')) AS resolved_total,
                COUNT(*) FILTER (WHERE warning_status NOT IN ('resolved', 'dismissed') AND warning_severity = 'high') AS high_priority_count,
                COUNT(*) FILTER (WHERE warning_status NOT IN ('resolved', 'dismissed') AND warning_severity = 'critical') AS critical_count
            FROM public.detection_results
            WHERE warning_status IS NOT NULL;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql)
                row = cur.fetchone()
        return {k: int(v or 0) for k, v in dict(row or {}).items()}

    # ------------------------------------------------------------------
    # Model Versions & Evaluations (consolidated in model_versions)
    # ------------------------------------------------------------------

    def list_models_and_evaluations(self, settings: Optional[Settings] = None) -> dict[str, Any]:
        models_sql = """
            SELECT mv.id, mv.model_name, mv.algorithm, mv.version, mv.model_file_path,
                   mv.training_dataset_id, d.name AS training_dataset_name,
                   mv.is_active, mv.is_supervised, mv.hyperparameters, mv.feature_columns,
                   mv.accuracy::float8, mv.precision::float8, mv.recall::float8,
                   mv.f1_score::float8, mv.roc_auc::float8, mv.evaluated_at,
                   mv.created_at
            FROM public.model_versions mv
            LEFT JOIN public.datasets d ON d.id = mv.training_dataset_id
            ORDER BY mv.created_at DESC;
        """
        eval_sql = """
            SELECT mv.id AS id, mv.id AS model_version_id, mv.model_name, mv.algorithm, mv.version,
                   mv.is_supervised, d.name AS training_dataset_name,
                   mv.accuracy::float8, mv.precision::float8, mv.recall::float8,
                   mv.f1_score::float8, mv.roc_auc::float8,
                   mv.confusion_matrix, mv.evaluation_details, mv.evaluation_history,
                   mv.evaluated_at
            FROM public.model_versions mv
            LEFT JOIN public.datasets d ON d.id = mv.training_dataset_id
            WHERE mv.evaluated_at IS NOT NULL
            ORDER BY mv.evaluated_at DESC;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(models_sql)
                models = [dict(r) for r in cur.fetchall()]
                cur.execute(eval_sql)
                evaluations = [dict(r) for r in cur.fetchall()]
        return {"models": models, "evaluations": evaluations}

    # ------------------------------------------------------------------
    # Investigations & Notes
    # ------------------------------------------------------------------

    def create_investigation(
        self,
        *,
        detection_result_id: UUID,
        assigned_to: Optional[UUID],
        priority: str,
        findings: Optional[str],
        settings: Optional[Settings] = None,
    ) -> dict[str, Any]:
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    "SELECT id, consumer_id FROM public.detection_results WHERE id = %s::uuid LIMIT 1;",
                    (str(detection_result_id),),
                )
                det = cur.fetchone()
                if not det:
                    raise KeyError("Detection result not found.")

                cur.execute(
                    """
                    SELECT id FROM public.investigations
                    WHERE detection_result_id = %s::uuid
                    LIMIT 1;
                    """,
                    (str(detection_result_id),),
                )
                if cur.fetchone():
                    raise ValueError("An investigation already exists for this detection result.")

                cur.execute(
                    """
                    INSERT INTO public.investigations (
                        detection_result_id, consumer_id, assigned_to, status, priority, findings
                    )
                    VALUES (%s::uuid, %s::uuid, %s::uuid, 'pending', %s, %s)
                    RETURNING id;
                    """,
                    (
                        str(detection_result_id),
                        str(det["consumer_id"]),
                        str(assigned_to) if assigned_to else None,
                        priority,
                        findings,
                    ),
                )
                inv_id = cur.fetchone()["id"]
                cur.execute(
                    "UPDATE public.detection_results SET investigation_status = 'pending' WHERE id = %s::uuid;",
                    (str(detection_result_id),),
                )
            conn.commit()
        return self.get_investigation_detail(UUID(str(inv_id)), settings=settings)  # type: ignore[return-value]

    def list_investigations(
        self,
        *,
        status_filter: Optional[str] = None,
        priority: Optional[str] = None,
        search: Optional[str] = None,
        limit: int = 30,
        offset: int = 0,
        settings: Optional[Settings] = None,
    ) -> tuple[list[dict[str, Any]], int]:
        conditions = ["1=1"]
        params: list[object] = []
        if status_filter:
            conditions.append("i.status = %s")
            params.append(status_filter)
        if priority:
            conditions.append("i.priority = %s")
            params.append(priority)
        if search and search.strip():
            conditions.append("(c.consumer_number ILIKE %s OR COALESCE(p.full_name, '') ILIKE %s)")
            like = f"%{search.strip()}%"
            params.extend([like, like])

        where_sql = " WHERE " + " AND ".join(conditions)
        count_sql = f"""
            SELECT COUNT(*)
            FROM public.investigations i
            JOIN public.consumers c ON c.id = i.consumer_id
            LEFT JOIN public.profiles p ON p.id = i.assigned_to
            {where_sql};
        """
        query_sql = f"""
            SELECT i.id, i.detection_result_id, i.consumer_id, c.consumer_number,
                   i.assigned_to, COALESCE(p.full_name, 'Unassigned') AS assigned_to_name,
                   i.status, i.priority, i.findings, i.conclusion,
                   dr.anomaly_score::float8, dr.risk_level, run.algorithm,
                   i.created_at, i.updated_at, i.closed_at
            FROM public.investigations i
            JOIN public.consumers c ON c.id = i.consumer_id
            JOIN public.detection_results dr ON dr.id = i.detection_result_id
            JOIN public.detection_runs run ON run.id = dr.detection_run_id
            LEFT JOIN public.profiles p ON p.id = i.assigned_to
            {where_sql}
            ORDER BY i.updated_at DESC
            LIMIT %s OFFSET %s;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(count_sql, tuple(params))
                total = int(cur.fetchone()[0])
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query_sql, tuple(params + [limit, offset]))
                items = [dict(r) for r in cur.fetchall()]
        return items, total

    def get_investigation_detail(
        self,
        investigation_id: UUID,
        settings: Optional[Settings] = None,
    ) -> Optional[dict[str, Any]]:
        inv_sql = """
            SELECT i.id, i.detection_result_id, i.consumer_id, c.consumer_number,
                   c.average_consumption::float8, c.total_consumption::float8,
                   c.minimum_consumption::float8, c.maximum_consumption::float8,
                   i.assigned_to, COALESCE(p.full_name, 'Unassigned') AS assigned_to_name,
                   i.status, i.priority, i.findings, i.conclusion,
                   COALESCE(i.notes, '[]'::jsonb) AS notes,
                   dr.anomaly_score::float8, dr.risk_level, dr.predicted_label, dr.explanation,
                   run.algorithm, d.name AS dataset_name,
                   i.created_at, i.updated_at, i.closed_at
            FROM public.investigations i
            JOIN public.consumers c ON c.id = i.consumer_id
            JOIN public.detection_results dr ON dr.id = i.detection_result_id
            JOIN public.detection_runs run ON run.id = dr.detection_run_id
            JOIN public.datasets d ON d.id = run.dataset_id
            LEFT JOIN public.profiles p ON p.id = i.assigned_to
            WHERE i.id = %s::uuid
            LIMIT 1;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(inv_sql, (str(investigation_id),))
                row = cur.fetchone()
                if not row:
                    return None
                inv = dict(row)
                inv["notes"] = list(inv.get("notes") or [])
        return inv

    def update_investigation(
        self,
        *,
        investigation_id: UUID,
        status: Optional[str] = None,
        priority: Optional[str] = None,
        assigned_to: Optional[UUID] = None,
        update_assignee: bool = False,
        findings: Optional[str] = None,
        conclusion: Optional[str] = None,
        settings: Optional[Settings] = None,
    ) -> Optional[dict[str, Any]]:
        sets: list[str] = []
        params: list[object] = []
        if status is not None:
            sets.append("status = %s")
            params.append(status)
            if status in {"closed", "verified", "dismissed"}:
                sets.append("closed_at = timezone('utc', now())")
            else:
                sets.append("closed_at = NULL")
        if priority is not None:
            sets.append("priority = %s")
            params.append(priority)
        if update_assignee:
            sets.append("assigned_to = %s::uuid")
            params.append(str(assigned_to) if assigned_to else None)
        if findings is not None:
            sets.append("findings = %s")
            params.append(findings)
        if conclusion is not None:
            sets.append("conclusion = %s")
            params.append(conclusion)

        if not sets:
            return self.get_investigation_detail(investigation_id, settings=settings)

        params.append(str(investigation_id))
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    f"""
                    UPDATE public.investigations
                    SET {", ".join(sets)}
                    WHERE id = %s::uuid
                    RETURNING id, detection_result_id, status;
                    """,
                    tuple(params),
                )
                updated = cur.fetchone()
                if not updated:
                    return None
                if status is not None:
                    cur.execute(
                        "UPDATE public.detection_results SET investigation_status = %s WHERE id = %s::uuid;",
                        (status, str(updated["detection_result_id"])),
                    )
            conn.commit()
        return self.get_investigation_detail(investigation_id, settings=settings)

    def add_investigation_note(
        self,
        *,
        investigation_id: UUID,
        user_id: UUID,
        note: str,
        settings: Optional[Settings] = None,
    ) -> dict[str, Any]:
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    "SELECT full_name, role FROM public.profiles WHERE id = %s::uuid;",
                    (str(user_id),),
                )
                prof = cur.fetchone()
                author_name = prof["full_name"] if prof else "Operator"
                author_role = prof["role"] if prof else "analyst"
                created_at = datetime.now(timezone.utc)
                entry = {
                    "id": str(uuid4()),
                    "investigation_id": str(investigation_id),
                    "user_id": str(user_id),
                    "author_name": author_name,
                    "author_role": author_role,
                    "note": note.strip(),
                    "created_at": created_at.isoformat(),
                }
                cur.execute(
                    """
                    UPDATE public.investigations
                    SET notes = COALESCE(notes, '[]'::jsonb) || %s::jsonb,
                        updated_at = timezone('utc', now())
                    WHERE id = %s::uuid
                    RETURNING id;
                    """,
                    (json.dumps([entry]), str(investigation_id)),
                )
                if not cur.fetchone():
                    raise KeyError("Investigation not found.")
            conn.commit()
        return entry

    # ------------------------------------------------------------------
    # Generated Reports
    # ------------------------------------------------------------------

    def create_generated_report(
        self,
        *,
        report_id: UUID,
        report_name: str,
        report_type: str,
        report_format: str,
        storage_path: str,
        dataset_id: Optional[UUID],
        detection_run_id: Optional[UUID],
        generated_by: UUID,
        summary: dict[str, Any],
        settings: Optional[Settings] = None,
    ) -> dict[str, Any]:
        sql = """
            INSERT INTO public.generated_reports (
                id, report_name, report_type, report_format, storage_path,
                dataset_id, detection_run_id, generated_by, summary
            )
            VALUES (%s::uuid, %s, %s, %s, %s, %s::uuid, %s::uuid, %s::uuid, %s::jsonb)
            RETURNING id, report_name, report_type, report_format, storage_path,
                      dataset_id, detection_run_id, generated_by, summary, created_at;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    sql,
                    (
                        str(report_id),
                        report_name,
                        report_type,
                        report_format,
                        storage_path,
                        str(dataset_id) if dataset_id else None,
                        str(detection_run_id) if detection_run_id else None,
                        str(generated_by),
                        json.dumps(summary),
                    ),
                )
                row = dict(cur.fetchone())
            conn.commit()
        return row

    def list_generated_reports(
        self,
        limit: int = 50,
        offset: int = 0,
        settings: Optional[Settings] = None,
    ) -> list[dict[str, Any]]:
        sql = """
            SELECT gr.id, gr.report_name, gr.report_type, gr.report_format,
                   gr.dataset_id, d.name AS dataset_name,
                   gr.detection_run_id, dr.algorithm AS detection_algorithm,
                   gr.generated_by, COALESCE(p.full_name, 'Operator') AS generated_by_name,
                   gr.summary, gr.created_at
            FROM public.generated_reports gr
            LEFT JOIN public.datasets d ON d.id = gr.dataset_id
            LEFT JOIN public.detection_runs dr ON dr.id = gr.detection_run_id
            LEFT JOIN public.profiles p ON p.id = gr.generated_by
            ORDER BY gr.created_at DESC
            LIMIT %s OFFSET %s;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, (limit, offset))
                return [dict(r) for r in cur.fetchall()]

    def get_generated_report(
        self,
        report_id: UUID,
        settings: Optional[Settings] = None,
    ) -> Optional[dict[str, Any]]:
        sql = """
            SELECT id, report_name, report_type, report_format, storage_path,
                   dataset_id, detection_run_id, generated_by, summary, created_at
            FROM public.generated_reports
            WHERE id = %s::uuid
            LIMIT 1;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql, (str(report_id),))
                row = cur.fetchone()
        return dict(row) if row else None

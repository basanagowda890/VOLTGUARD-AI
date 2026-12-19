import json
from typing import Any, Optional
from uuid import UUID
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
                cur.execute(sql, (str(dataset_id), algorithm))
                return bool(cur.fetchone()[0])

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

        warn_cids: list[str] = []
        warn_types: list[str] = []
        warn_sevs: list[str] = []
        warn_descs: list[str] = []

        suspicious_count = 0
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
                warn_cids.append(c_uuid)
                warn_types.append(f"{algorithm} ({item['risk_level']} risk)")
                warn_sevs.append(str(item["risk_level"]))
                warn_descs.append(str(desc))

        insert_res_sql = """
            INSERT INTO public.detection_results (
                detection_run_id, consumer_id, anomaly_score, risk_level,
                predicted_label, explanation, investigation_status
            )
            SELECT %s::uuid, cid, score, r_lvl, p_lbl, expl::jsonb, 'pending'
            FROM unnest(%s::uuid[], %s::float8[], %s::text[], %s::text[], %s::text[])
                 AS t(cid, score, r_lvl, p_lbl, expl)
            ON CONFLICT (detection_run_id, consumer_id) DO UPDATE
            SET anomaly_score = EXCLUDED.anomaly_score,
                risk_level = EXCLUDED.risk_level,
                predicted_label = EXCLUDED.predicted_label,
                explanation = EXCLUDED.explanation;
        """
        for start in range(0, len(res_cids), batch_size):
            end = start + batch_size
            cur.execute(
                insert_res_sql,
                (
                    run_id_str,
                    res_cids[start:end],
                    res_scores[start:end],
                    res_risks[start:end],
                    res_labels[start:end],
                    res_expls[start:end],
                ),
            )

        if warn_cids:
            insert_warn_sql = """
                INSERT INTO public.early_warnings (
                    consumer_id, detection_run_id, warning_type, severity, description, status
                )
                SELECT cid, %s::uuid, w_type, sev, descr, 'open'
                FROM unnest(%s::uuid[], %s::text[], %s::text[], %s::text[])
                     AS t(cid, w_type, sev, descr);
            """
            for start in range(0, len(warn_cids), batch_size):
                end = start + batch_size
                cur.execute(
                    insert_warn_sql,
                    (
                        run_id_str,
                        warn_cids[start:end],
                        warn_types[start:end],
                        warn_sevs[start:end],
                        warn_descs[start:end],
                    ),
                )

        return len(res_cids), suspicious_count, len(warn_cids)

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
        Atomically register model_version, model_evaluation, batch-insert detection_results,
        generate batch early_warnings for high/critical records, and mark detection_run completed.
        """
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
                cur.execute(
                    """
                    INSERT INTO public.model_versions (
                        model_name, algorithm, version, model_file_path,
                        training_dataset_id, is_active, is_supervised,
                        hyperparameters, feature_columns
                    )
                    VALUES (%s, %s, %s, %s, %s::uuid, TRUE, %s, %s::jsonb, %s::jsonb)
                    RETURNING id;
                    """,
                    (
                        model_name,
                        algorithm,
                        version_str,
                        artifact_filename,
                        str(dataset_id),
                        is_supervised,
                        json.dumps(hyperparameters),
                        json.dumps(feature_names),
                    ),
                )
                model_version_id = cur.fetchone()["id"]

                cur.execute(
                    """
                    INSERT INTO public.model_evaluations (
                        model_version_id, accuracy, precision, recall, f1_score,
                        roc_auc, confusion_matrix, evaluation_details
                    )
                    VALUES (%s::uuid, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb);
                    """,
                    (
                        str(model_version_id),
                        metrics.get("accuracy") if metrics else None,
                        metrics.get("precision") if metrics else None,
                        metrics.get("recall") if metrics else None,
                        metrics.get("f1_score") if metrics else None,
                        metrics.get("roc_auc") if metrics else None,
                        json.dumps(metrics.get("confusion_matrix", {}) if metrics else {}),
                        json.dumps(evaluation_details),
                    ),
                )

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
        if run_id:
            conditions.append("res.detection_run_id = %s::uuid")
            params.append(str(run_id))
        if dataset_id:
            conditions.append("run.dataset_id = %s::uuid")
            params.append(str(dataset_id))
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

        where_sql = " WHERE " + " AND ".join(conditions)
        count_sql = f"""
            SELECT COUNT(*)
            FROM public.detection_results res
            JOIN public.detection_runs run ON run.id = res.detection_run_id
            JOIN public.consumers c ON c.id = res.consumer_id
            {where_sql};
        """
        query_sql = f"""
            SELECT res.id, res.detection_run_id, res.consumer_id,
                   c.consumer_number, run.dataset_id, d.name AS dataset_name,
                   run.algorithm, mv.version AS model_version,
                   c.average_consumption::float8, c.total_consumption::float8,
                   res.anomaly_score::float8, res.risk_level, res.predicted_label,
                   res.explanation, res.investigation_status, res.created_at
            FROM public.detection_results res
            JOIN public.detection_runs run ON run.id = res.detection_run_id
            JOIN public.datasets d ON d.id = run.dataset_id
            JOIN public.consumers c ON c.id = res.consumer_id
            LEFT JOIN public.model_versions mv ON mv.id = run.model_version_id
            {where_sql}
            ORDER BY res.anomaly_score DESC, res.created_at DESC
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
    # Early Warnings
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
        conditions = []
        if include_resolved:
            conditions.append("ew.status IN ('resolved', 'dismissed')")
        else:
            conditions.append("ew.status NOT IN ('resolved', 'dismissed')")

        params: list[object] = []
        if severity:
            conditions.append("ew.severity = %s")
            params.append(severity)
        if status_filter:
            conditions.append("ew.status = %s")
            params.append(status_filter)

        where_sql = " WHERE " + " AND ".join(conditions)
        count_sql = f"SELECT COUNT(*) FROM public.early_warnings ew {where_sql};"
        query_sql = f"""
            SELECT ew.id, ew.consumer_id, c.consumer_number, ew.detection_run_id,
                   run.algorithm, d.name AS dataset_name,
                   ew.warning_type, ew.severity, ew.description, ew.status,
                   ew.created_at, ew.resolved_at
            FROM public.early_warnings ew
            JOIN public.consumers c ON c.id = ew.consumer_id
            JOIN public.detection_runs run ON run.id = ew.detection_run_id
            JOIN public.datasets d ON d.id = run.dataset_id
            {where_sql}
            ORDER BY ew.created_at DESC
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
            UPDATE public.early_warnings
            SET status = %s,
                resolved_at = {resolved_expr}
            WHERE id = %s::uuid
            RETURNING id, consumer_id, detection_run_id, warning_type, severity, description, status, created_at, resolved_at;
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
                COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'dismissed')) AS active_total,
                COUNT(*) FILTER (WHERE status = 'open') AS open_count,
                COUNT(*) FILTER (WHERE status = 'acknowledged') AS acknowledged_count,
                COUNT(*) FILTER (WHERE status = 'escalated') AS escalated_count,
                COUNT(*) FILTER (WHERE status IN ('resolved', 'dismissed')) AS resolved_total,
                COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'dismissed') AND severity = 'high') AS high_priority_count,
                COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'dismissed') AND severity = 'critical') AS critical_count
            FROM public.early_warnings;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql)
                row = cur.fetchone()
        return {k: int(v or 0) for k, v in dict(row or {}).items()}

    # ------------------------------------------------------------------
    # Model Versions & Evaluations
    # ------------------------------------------------------------------

    def list_models_and_evaluations(self, settings: Optional[Settings] = None) -> dict[str, Any]:
        models_sql = """
            SELECT mv.id, mv.model_name, mv.algorithm, mv.version, mv.model_file_path,
                   mv.training_dataset_id, d.name AS training_dataset_name,
                   mv.is_active, mv.is_supervised, mv.hyperparameters, mv.feature_columns,
                   mv.created_at
            FROM public.model_versions mv
            LEFT JOIN public.datasets d ON d.id = mv.training_dataset_id
            ORDER BY mv.created_at DESC;
        """
        eval_sql = """
            SELECT me.id, me.model_version_id, mv.model_name, mv.algorithm, mv.version,
                   mv.is_supervised, d.name AS training_dataset_name,
                   me.accuracy::float8, me.precision::float8, me.recall::float8,
                   me.f1_score::float8, me.roc_auc::float8,
                   me.confusion_matrix, me.evaluation_details, me.evaluated_at
            FROM public.model_evaluations me
            JOIN public.model_versions mv ON mv.id = me.model_version_id
            LEFT JOIN public.datasets d ON d.id = mv.training_dataset_id
            ORDER BY me.evaluated_at DESC;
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
        notes_sql = """
            SELECT n.id, n.investigation_id, n.user_id,
                   COALESCE(p.full_name, 'Operator') AS author_name,
                   COALESCE(p.role, 'analyst') AS author_role,
                   n.note, n.created_at
            FROM public.investigation_notes n
            LEFT JOIN public.profiles p ON p.id = n.user_id
            WHERE n.investigation_id = %s::uuid
            ORDER BY n.created_at ASC;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(inv_sql, (str(investigation_id),))
                row = cur.fetchone()
                if not row:
                    return None
                inv = dict(row)
                cur.execute(notes_sql, (str(investigation_id),))
                inv["notes"] = [dict(r) for r in cur.fetchall()]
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
                    "SELECT id FROM public.investigations WHERE id = %s::uuid LIMIT 1;",
                    (str(investigation_id),),
                )
                if not cur.fetchone():
                    raise KeyError("Investigation not found.")

                cur.execute(
                    """
                    INSERT INTO public.investigation_notes (investigation_id, user_id, note)
                    VALUES (%s::uuid, %s::uuid, %s)
                    RETURNING id, investigation_id, user_id, note, created_at;
                    """,
                    (str(investigation_id), str(user_id), note.strip()),
                )
                row = dict(cur.fetchone())
                cur.execute(
                    "SELECT full_name, role FROM public.profiles WHERE id = %s::uuid;",
                    (str(user_id),),
                )
                prof = cur.fetchone()
            conn.commit()
        return {
            **row,
            "author_name": prof["full_name"] if prof else "Operator",
            "author_role": prof["role"] if prof else "analyst",
        }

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

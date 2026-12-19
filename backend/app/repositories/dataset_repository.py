import json
from typing import Any, Optional
from uuid import UUID
from psycopg.rows import dict_row

from app.core.config import Settings
from app.integrations.supabase import get_postgres_connection
from app.schemas.dataset import (
    DatasetColumnSchema,
    DatasetConsumerResponse,
    DatasetDetailResponse,
    DatasetStatus,
    DatasetSummaryResponse,
)


class DatasetDeleteRestrictedError(RuntimeError):
    """Raised when a dataset is referenced by detection runs or investigations."""


class DatasetRepository:
    """PostgreSQL repository for datasets, dataset_columns, and batched consumer inserts."""

    def create_dataset(
        self,
        *,
        dataset_id: UUID,
        name: str,
        original_filename: str,
        storage_path: str,
        file_type: str,
        file_size: int,
        uploaded_by: UUID,
        total_consumers: int,
        total_records: int,
        status: DatasetStatus,
        validation_summary: dict[str, Any],
        quality_report: dict[str, Any],
        preprocessing_config: dict[str, Any],
        processing_metadata: dict[str, Any],
        columns_metadata: list[dict[str, Any]],
        settings: Optional[Settings] = None,
    ) -> DatasetDetailResponse:
        insert_dataset_sql = """
            INSERT INTO public.datasets (
                id, name, original_filename, storage_path, file_type, file_size,
                total_consumers, total_records, status, uploaded_by,
                validation_summary, quality_report, preprocessing_config, processing_metadata
            )
            VALUES (
                %s::uuid, %s, %s, %s, %s, %s,
                %s, %s, %s, %s::uuid,
                %s::jsonb, %s::jsonb, %s::jsonb, %s::jsonb
            )
            RETURNING id, name, original_filename, file_type, file_size,
                      total_consumers, total_records, status, uploaded_by,
                      uploaded_at, created_at, updated_at,
                      validation_summary, quality_report, preprocessing_config,
                      preprocessing_summary, processing_metadata;
        """
        insert_col_sql = """
            INSERT INTO public.dataset_columns (
                dataset_id, column_name, data_type, is_required, missing_count, metadata
            )
            VALUES (%s::uuid, %s, %s, %s, %s, %s::jsonb)
            ON CONFLICT (dataset_id, column_name) DO UPDATE
            SET data_type = EXCLUDED.data_type,
                is_required = EXCLUDED.is_required,
                missing_count = EXCLUDED.missing_count,
                metadata = EXCLUDED.metadata;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    insert_dataset_sql,
                    (
                        str(dataset_id),
                        name,
                        original_filename,
                        storage_path,
                        file_type,
                        file_size,
                        total_consumers,
                        total_records,
                        status,
                        str(uploaded_by),
                        json.dumps(validation_summary),
                        json.dumps(quality_report),
                        json.dumps(preprocessing_config),
                        json.dumps(processing_metadata),
                    ),
                )
                ds_row = cur.fetchone()
                if columns_metadata:
                    cur.executemany(
                        insert_col_sql,
                        [
                            (
                                str(dataset_id),
                                col["column_name"],
                                col["data_type"],
                                bool(col["is_required"]),
                                int(col["missing_count"]),
                                json.dumps(col["metadata"]),
                            )
                            for col in columns_metadata
                        ],
                    )
                cur.execute(
                    """
                    SELECT id, dataset_id, column_name, data_type, is_required, missing_count, metadata, created_at
                    FROM public.dataset_columns
                    WHERE dataset_id = %s::uuid
                    ORDER BY is_required DESC, column_name ASC;
                    """,
                    (str(dataset_id),),
                )
                col_rows = cur.fetchall()
            conn.commit()

        return DatasetDetailResponse(
            **DatasetSummaryResponse.model_validate(ds_row).model_dump(),
            columns=[DatasetColumnSchema.model_validate(c) for c in col_rows],
        )

    def get_storage_path(self, dataset_id: UUID, settings: Optional[Settings] = None) -> Optional[str]:
        sql = "SELECT storage_path FROM public.datasets WHERE id = %s::uuid LIMIT 1;"
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(sql, (str(dataset_id),))
                row = cur.fetchone()
        return str(row[0]) if row else None

    def list_datasets(
        self,
        *,
        limit: int = 20,
        offset: int = 0,
        status_filter: Optional[DatasetStatus] = None,
        settings: Optional[Settings] = None,
    ) -> tuple[list[DatasetSummaryResponse], int]:
        where_clause = ""
        params: list[object] = []
        if status_filter:
            where_clause = "WHERE status = %s"
            params.append(status_filter)

        count_sql = f"SELECT COUNT(*) FROM public.datasets {where_clause};"
        list_sql = f"""
            SELECT id, name, original_filename, file_type, file_size,
                   total_consumers, total_records, status, uploaded_by,
                   uploaded_at, created_at, updated_at,
                   validation_summary, quality_report, preprocessing_config,
                   preprocessing_summary, processing_metadata
            FROM public.datasets
            {where_clause}
            ORDER BY uploaded_at DESC
            LIMIT %s OFFSET %s;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(count_sql, tuple(params))
                total = int(cur.fetchone()[0])
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(list_sql, tuple(params + [limit, offset]))
                rows = cur.fetchall()
        return [DatasetSummaryResponse.model_validate(r) for r in rows], total

    def get_dataset_by_id(
        self,
        dataset_id: UUID,
        settings: Optional[Settings] = None,
    ) -> Optional[DatasetDetailResponse]:
        ds_sql = """
            SELECT id, name, original_filename, file_type, file_size,
                   total_consumers, total_records, status, uploaded_by,
                   uploaded_at, created_at, updated_at,
                   validation_summary, quality_report, preprocessing_config,
                   preprocessing_summary, processing_metadata
            FROM public.datasets
            WHERE id = %s::uuid
            LIMIT 1;
        """
        col_sql = """
            SELECT id, dataset_id, column_name, data_type, is_required, missing_count, metadata, created_at
            FROM public.dataset_columns
            WHERE dataset_id = %s::uuid
            ORDER BY is_required DESC, column_name ASC;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(ds_sql, (str(dataset_id),))
                ds_row = cur.fetchone()
                if not ds_row:
                    return None
                cur.execute(col_sql, (str(dataset_id),))
                col_rows = cur.fetchall()

        return DatasetDetailResponse(
            **DatasetSummaryResponse.model_validate(ds_row).model_dump(),
            columns=[DatasetColumnSchema.model_validate(c) for c in col_rows],
        )

    def update_status(
        self,
        dataset_id: UUID,
        status: DatasetStatus,
        processing_metadata: Optional[dict[str, Any]] = None,
        settings: Optional[Settings] = None,
    ) -> None:
        if processing_metadata is None:
            sql = "UPDATE public.datasets SET status = %s WHERE id = %s::uuid;"
            params: tuple[object, ...] = (status, str(dataset_id))
        else:
            sql = "UPDATE public.datasets SET status = %s, processing_metadata = %s::jsonb WHERE id = %s::uuid;"
            params = (status, json.dumps(processing_metadata), str(dataset_id))

        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
            conn.commit()

    def update_validation_and_columns(
        self,
        *,
        dataset_id: UUID,
        status: DatasetStatus,
        total_consumers: int,
        total_records: int,
        validation_summary: dict[str, Any],
        quality_report: dict[str, Any],
        processing_metadata: dict[str, Any],
        columns_metadata: list[dict[str, Any]],
        settings: Optional[Settings] = None,
    ) -> Optional[DatasetDetailResponse]:
        update_sql = """
            UPDATE public.datasets
            SET status = %s,
                total_consumers = %s,
                total_records = %s,
                validation_summary = %s::jsonb,
                quality_report = %s::jsonb,
                processing_metadata = %s::jsonb
            WHERE id = %s::uuid;
        """
        delete_cols_sql = "DELETE FROM public.dataset_columns WHERE dataset_id = %s::uuid;"
        insert_col_sql = """
            INSERT INTO public.dataset_columns (
                dataset_id, column_name, data_type, is_required, missing_count, metadata
            )
            VALUES (%s::uuid, %s, %s, %s, %s, %s::jsonb)
            ON CONFLICT (dataset_id, column_name) DO UPDATE
            SET data_type = EXCLUDED.data_type,
                is_required = EXCLUDED.is_required,
                missing_count = EXCLUDED.missing_count,
                metadata = EXCLUDED.metadata;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    update_sql,
                    (
                        status,
                        total_consumers,
                        total_records,
                        json.dumps(validation_summary),
                        json.dumps(quality_report),
                        json.dumps(processing_metadata),
                        str(dataset_id),
                    ),
                )
                cur.execute(delete_cols_sql, (str(dataset_id),))
                if columns_metadata:
                    cur.executemany(
                        insert_col_sql,
                        [
                            (
                                str(dataset_id),
                                col["column_name"],
                                col["data_type"],
                                bool(col["is_required"]),
                                int(col["missing_count"]),
                                json.dumps(col["metadata"]),
                            )
                            for col in columns_metadata
                        ],
                    )
            conn.commit()
        return self.get_dataset_by_id(dataset_id, settings=settings)

    def save_preprocessing(
        self,
        *,
        dataset_id: UUID,
        preprocessing_config: dict[str, Any],
        preprocessing_summary: dict[str, Any],
        settings: Optional[Settings] = None,
    ) -> Optional[DatasetDetailResponse]:
        sql = """
            UPDATE public.datasets
            SET preprocessing_config = %s::jsonb,
                preprocessing_summary = %s::jsonb
            WHERE id = %s::uuid;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    sql,
                    (
                        json.dumps(preprocessing_config),
                        json.dumps(preprocessing_summary),
                        str(dataset_id),
                    ),
                )
            conn.commit()
        return self.get_dataset_by_id(dataset_id, settings=settings)

    def batch_upsert_consumers_and_complete(
        self,
        *,
        dataset_id: UUID,
        consumer_rows: list[dict[str, Any]],
        batch_size: int,
        preprocessing_config: dict[str, Any],
        preprocessing_summary: dict[str, Any],
        processing_metadata: dict[str, Any],
        settings: Optional[Settings] = None,
    ) -> int:
        """
        Batch-upsert consumer records in chunks inside a PostgreSQL transaction using
        uq_consumers_dataset_consumer_number, then mark the dataset completed.
        Rolls back atomically if any batch fails so datasets never mark completed partially.
        """
        upsert_sql = """
            INSERT INTO public.consumers (
                dataset_id,
                consumer_number,
                theft_flag,
                total_consumption,
                average_consumption,
                minimum_consumption,
                maximum_consumption,
                missing_values_count
            )
            VALUES (%s::uuid, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (dataset_id, consumer_number) DO UPDATE
            SET theft_flag = EXCLUDED.theft_flag,
                total_consumption = EXCLUDED.total_consumption,
                average_consumption = EXCLUDED.average_consumption,
                minimum_consumption = EXCLUDED.minimum_consumption,
                maximum_consumption = EXCLUDED.maximum_consumption,
                missing_values_count = EXCLUDED.missing_values_count;
        """
        # Ensure uniqueness per consumer_number within this ingestion run so ON CONFLICT never collides inside one batch
        deduped_map: dict[str, dict[str, Any]] = {}
        for row in consumer_rows:
            cnum = str(row["consumer_number"])
            if cnum not in deduped_map:
                deduped_map[cnum] = row
        deduped_rows = list(deduped_map.values())

        inserted_total = 0
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                for start in range(0, len(deduped_rows), batch_size):
                    chunk = deduped_rows[start : start + batch_size]
                    cur.executemany(
                        upsert_sql,
                        [
                            (
                                str(dataset_id),
                                row["consumer_number"],
                                row["theft_flag"],
                                row["total_consumption"],
                                row["average_consumption"],
                                row["minimum_consumption"],
                                row["maximum_consumption"],
                                row["missing_values_count"],
                            )
                            for row in chunk
                        ],
                    )
                    inserted_total += len(chunk)

                cur.execute(
                    """
                    UPDATE public.datasets
                    SET status = 'completed',
                        total_consumers = %s,
                        preprocessing_config = %s::jsonb,
                        preprocessing_summary = %s::jsonb,
                        processing_metadata = %s::jsonb
                    WHERE id = %s::uuid;
                    """,
                    (
                        inserted_total,
                        json.dumps(preprocessing_config),
                        json.dumps(preprocessing_summary),
                        json.dumps(processing_metadata),
                        str(dataset_id),
                    ),
                )
            conn.commit()
        return inserted_total

    def list_dataset_consumers(
        self,
        *,
        dataset_id: UUID,
        limit: int = 50,
        offset: int = 0,
        search: Optional[str] = None,
        theft_flag: Optional[int] = None,
        settings: Optional[Settings] = None,
    ) -> tuple[list[DatasetConsumerResponse], int]:
        conditions = ["dataset_id = %s::uuid"]
        params: list[object] = [str(dataset_id)]

        if search and search.strip():
            conditions.append("consumer_number ILIKE %s")
            params.append(f"%{search.strip()}%")
        if theft_flag in (0, 1):
            conditions.append("theft_flag = %s")
            params.append(theft_flag)

        where_sql = " WHERE " + " AND ".join(conditions)
        count_sql = f"SELECT COUNT(*) FROM public.consumers {where_sql};"
        query_sql = f"""
            SELECT id, dataset_id, consumer_number, theft_flag,
                   total_consumption::float8, average_consumption::float8,
                   minimum_consumption::float8, maximum_consumption::float8,
                   missing_values_count, created_at, updated_at
            FROM public.consumers
            {where_sql}
            ORDER BY consumer_number ASC
            LIMIT %s OFFSET %s;
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(count_sql, tuple(params))
                total = int(cur.fetchone()[0])
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query_sql, tuple(params + [limit, offset]))
                rows = cur.fetchall()
        return [DatasetConsumerResponse.model_validate(r) for r in rows], total

    def delete_dataset_safely(
        self,
        dataset_id: UUID,
        settings: Optional[Settings] = None,
    ) -> str:
        """
        Verify dataset is not referenced by detection_runs or investigations, then
        delete unreferenced consumers, dataset_columns, and dataset record atomically.
        Returns the storage_path for post-commit storage cleanup.
        """
        with get_postgres_connection(settings) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT storage_path FROM public.datasets WHERE id = %s::uuid LIMIT 1;",
                    (str(dataset_id),),
                )
                row = cur.fetchone()
                if not row:
                    raise KeyError("Dataset not found.")
                storage_path = str(row[0])

                cur.execute(
                    "SELECT COUNT(*) FROM public.detection_runs WHERE dataset_id = %s::uuid;",
                    (str(dataset_id),),
                )
                run_count = int(cur.fetchone()[0])
                if run_count > 0:
                    raise DatasetDeleteRestrictedError(
                        "Cannot delete dataset because it is referenced by existing AI detection runs."
                    )

                cur.execute(
                    """
                    SELECT COUNT(*)
                    FROM public.investigations i
                    JOIN public.consumers c ON c.id = i.consumer_id
                    WHERE c.dataset_id = %s::uuid;
                    """,
                    (str(dataset_id),),
                )
                inv_count = int(cur.fetchone()[0])
                if inv_count > 0:
                    raise DatasetDeleteRestrictedError(
                        "Cannot delete dataset because its consumers are referenced by investigation records."
                    )

                cur.execute("DELETE FROM public.consumers WHERE dataset_id = %s::uuid;", (str(dataset_id),))
                cur.execute("DELETE FROM public.dataset_columns WHERE dataset_id = %s::uuid;", (str(dataset_id),))
                cur.execute("DELETE FROM public.datasets WHERE id = %s::uuid;", (str(dataset_id),))
            conn.commit()
        return storage_path

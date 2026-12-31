from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
import tempfile
import time
from typing import Optional
from uuid import UUID, uuid4

from fastapi import HTTPException, UploadFile, status
from starlette.concurrency import run_in_threadpool

from app.core.config import Settings
from app.core.logging import logger
from app.integrations.storage import (
    StorageOperationError,
    StoragePayloadTooLargeError,
    build_dataset_storage_path,
    delete_dataset_object,
    download_dataset_to_tempfile,
    get_or_cache_dataset_csv,
    is_cached_dataset_path,
    sanitize_filename,
    upload_dataset_file,
)
from app.ml.preprocessing.sgcc_pipeline import (
    CsvFormatError,
    analyze_csv_file,
    inspect_csv_header_fast,
    preprocess_and_summarize_consumers_from_file,
)
from app.repositories.dataset_repository import (
    DatasetDeleteRestrictedError,
    DatasetRepository,
)
from app.schemas.dataset import (
    ColumnMappingConfig,
    DatasetDetailResponse,
    DatasetProcessResponse,
    DatasetStatisticsResponse,
    DatasetStatus,
    DatasetValidationResponse,
    DeleteDatasetResponse,
    PaginatedDatasetConsumersResponse,
    PaginatedDatasetsResponse,
    PreprocessingConfigRequest,
)
from app.schemas.profile import ProfileResponse

ALLOWED_CSV_EXTENSIONS = {".csv"}
ALLOWED_CSV_MIME_TYPES = {
    "text/csv",
    "application/csv",
    "application/vnd.ms-excel",
    "text/plain",
    "application/octet-stream",  # accepted only when extension is strictly .csv and content validates
    "",
}
STREAM_CHUNK_BYTES = 1024 * 1024  # 1 MB upload read chunks


class DatasetService:
    """Orchestrates streamed CSV uploads (up to 500 MB), SGCC validation, preprocessing, and batch insertion."""

    def __init__(self, repo: DatasetRepository | None = None) -> None:
        self._repo = repo or DatasetRepository()

    async def upload_dataset(
        self,
        *,
        file: UploadFile,
        name: Optional[str],
        acting_user: ProfileResponse,
        settings: Settings,
    ) -> DatasetDetailResponse:
        upload_start = time.perf_counter()
        raw_filename = file.filename or ""
        content_type = (file.content_type or "").split(";")[0].strip().lower()
        logger.info(
            "Upload request received (filename=%s, content_type=%s, user_id=%s)",
            sanitize_filename(raw_filename) if raw_filename else "<empty>",
            content_type or "<none>",
            acting_user.id,
        )

        ext = PurePosixPath(raw_filename.replace("\\", "/")).suffix.lower()
        if ext not in ALLOWED_CSV_EXTENSIONS:
            await file.close()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid file extension. Only .csv electricity consumption datasets are accepted.",
            )

        if content_type not in ALLOWED_CSV_MIME_TYPES:
            await file.close()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported MIME type '{content_type}'. Expected text/csv.",
            )

        max_bytes = settings.max_dataset_upload_bytes
        actual_bytes = 0
        tmp_path: Optional[Path] = None

        try:
            # Stream incoming upload in 1 MB chunks to a temp file, validating ACTUAL byte count (never trusting Content-Length)
            with tempfile.NamedTemporaryFile(delete=False, suffix=".csv") as tmp:
                tmp_path = Path(tmp.name)
                while True:
                    chunk = await file.read(STREAM_CHUNK_BYTES)
                    if not chunk:
                        break
                    actual_bytes += len(chunk)
                    if actual_bytes > max_bytes:
                        raise HTTPException(
                            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                            detail=(
                                f"Uploaded file exceeds the maximum allowed size of "
                                f"{max_bytes // (1024 * 1024)} MB ({max_bytes:,} bytes)."
                            ),
                        )
                    tmp.write(chunk)

            if actual_bytes == 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Uploaded CSV file is empty.",
                )

            dataset_id = uuid4()
            safe_filename = sanitize_filename(raw_filename)
            logger.info(
                "File received successfully (dataset_id=%s, bytes=%d, elapsed=%.3fs)",
                dataset_id,
                actual_bytes,
                time.perf_counter() - upload_start,
            )

            # Fast O(1) header & first-row validation only (full validation & preprocessing run separately)
            logger.info("File validation started (dataset_id=%s, scope=header_preflight)", dataset_id)
            try:
                preflight = await run_in_threadpool(inspect_csv_header_fast, tmp_path)
            except CsvFormatError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=str(exc),
                ) from exc

            storage_path = build_dataset_storage_path(acting_user.id, dataset_id, safe_filename)
            resolved_name = (name or "").strip() or PurePosixPath(safe_filename).stem.replace("_", " ")

            storage_start = time.perf_counter()
            logger.info(
                "Storage upload started (dataset_id=%s, bytes=%d, bucket=%s)",
                dataset_id,
                actual_bytes,
                settings.dataset_storage_bucket,
            )
            try:
                stored_path = await run_in_threadpool(
                    upload_dataset_file,
                    storage_path=storage_path,
                    file_path=tmp_path,
                    content_type="text/csv",
                    settings=settings,
                )
            except StoragePayloadTooLargeError as exc:
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail=str(exc),
                ) from exc
            except StorageOperationError as exc:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=str(exc),
                ) from exc

            logger.info(
                "Storage upload completed (dataset_id=%s, elapsed=%.3fs)",
                dataset_id,
                time.perf_counter() - storage_start,
            )

            now_iso = datetime.now(timezone.utc).isoformat()
            default_prep_config = PreprocessingConfigRequest(
                missing_value_strategy="keep",
                duplicate_strategy="keep_first_consumer",
                negative_value_strategy="flag_only",
                invalid_numeric_strategy="set_missing",
                batch_size=settings.dataset_batch_size,
            ).model_dump()

            processing_metadata = {
                "upload_completed_at": now_iso,
                "validation_completed_at": None,
                "processing_started_at": None,
                "processing_completed_at": None,
                "total_processing_time_sec": None,
                "processed_consumers_count": 0,
                "rejected_records_count": 0,
                "error_details": None,
            }

            db_start = time.perf_counter()
            logger.info("Database metadata insertion started (dataset_id=%s)", dataset_id)
            try:
                created = await run_in_threadpool(
                    self._repo.create_dataset,
                    dataset_id=dataset_id,
                    name=resolved_name,
                    original_filename=safe_filename,
                    storage_path=stored_path,
                    file_type="text/csv",
                    file_size=actual_bytes,
                    uploaded_by=acting_user.id,
                    total_consumers=int(preflight.quality_report.get("total_consumers", 0)),
                    total_records=int(preflight.quality_report.get("total_records", 0)),
                    status="uploaded",
                    validation_summary=preflight.validation_summary,
                    quality_report=preflight.quality_report,
                    preprocessing_config=default_prep_config,
                    processing_metadata=processing_metadata,
                    columns_metadata=preflight.columns_metadata,
                    settings=settings,
                )
            except Exception as exc:
                await run_in_threadpool(delete_dataset_object, stored_path, settings=settings)
                logger.error("Dataset DB creation failed after storage upload: %s", type(exc).__name__)
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to save dataset metadata in PostgreSQL; storage upload rolled back.",
                ) from exc

            logger.info(
                "Database metadata insertion completed (dataset_id=%s, elapsed=%.3fs)",
                dataset_id,
                time.perf_counter() - db_start,
            )
            logger.info(
                "Upload response returned (dataset_id=%s, total_elapsed=%.3fs)",
                dataset_id,
                time.perf_counter() - upload_start,
            )
            return created
        finally:
            await file.close()
            if tmp_path is not None:
                tmp_path.unlink(missing_ok=True)

    def list_datasets(
        self,
        *,
        limit: int,
        offset: int,
        status_filter: Optional[DatasetStatus],
        settings: Settings,
    ) -> PaginatedDatasetsResponse:
        items, total = self._repo.list_datasets(
            limit=limit,
            offset=offset,
            status_filter=status_filter,
            settings=settings,
        )
        return PaginatedDatasetsResponse(items=items, total=total, limit=limit, offset=offset)

    def get_dataset(self, dataset_id: UUID, settings: Settings) -> DatasetDetailResponse:
        dataset = self._repo.get_dataset_by_id(dataset_id, settings=settings)
        if dataset is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Dataset not found.",
            )
        return dataset

    def get_validation(self, dataset_id: UUID, settings: Settings) -> DatasetValidationResponse:
        dataset = self.get_dataset(dataset_id, settings)
        return DatasetValidationResponse(
            dataset_id=dataset.id,
            status=dataset.status,
            validation_summary=dataset.validation_summary,
            columns=dataset.columns,
        )

    def get_statistics(self, dataset_id: UUID, settings: Settings) -> DatasetStatisticsResponse:
        dataset = self.get_dataset(dataset_id, settings)
        return DatasetStatisticsResponse(
            dataset_id=dataset.id,
            status=dataset.status,
            quality_report=dataset.quality_report,
            preprocessing_config=dataset.preprocessing_config,
            preprocessing_summary=dataset.preprocessing_summary,
            processing_metadata=dataset.processing_metadata,
            columns=dataset.columns,
        )

    def _download_stored_csv_tempfile(self, dataset_id: UUID, settings: Settings) -> Path:
        storage_path = self._repo.get_storage_path(dataset_id, settings=settings)
        if not storage_path:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found.")
        try:
            return get_or_cache_dataset_csv(
                storage_path,
                settings=settings,
                downloader=download_dataset_to_tempfile,
            )
        except StorageOperationError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=str(exc),
            ) from exc

    def download_dataset_file(self, dataset_id: UUID, settings: Settings) -> tuple[Path, str]:
        dataset = self.get_dataset(dataset_id, settings)
        tmp_path = self._download_stored_csv_tempfile(dataset_id, settings)
        safe_name = sanitize_filename(dataset.original_filename or dataset.name)
        return tmp_path, safe_name

    def validate_dataset(
        self,
        *,
        dataset_id: UUID,
        column_mapping: Optional[ColumnMappingConfig],
        settings: Settings,
    ) -> DatasetValidationResponse:
        existing = self.get_dataset(dataset_id, settings)
        meta = dict(existing.processing_metadata)
        self._repo.update_status(dataset_id, "validating", meta, settings=settings)

        tmp_path: Optional[Path] = None
        try:
            tmp_path = self._download_stored_csv_tempfile(dataset_id, settings)
            analysis = analyze_csv_file(
                tmp_path,
                column_mapping=column_mapping,
                chunk_rows=settings.csv_chunk_rows,
            )
        except CsvFormatError as exc:
            meta["error_details"] = str(exc)
            self._repo.update_status(dataset_id, "failed", meta, settings=settings)
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except HTTPException as exc:
            meta["error_details"] = str(exc.detail)
            self._repo.update_status(dataset_id, "failed", meta, settings=settings)
            raise
        finally:
            if tmp_path is not None and not is_cached_dataset_path(tmp_path):
                tmp_path.unlink(missing_ok=True)

        meta["validation_completed_at"] = datetime.now(timezone.utc).isoformat()
        meta["error_details"] = None

        next_status: DatasetStatus = "completed" if existing.status == "completed" else "uploaded"
        updated = self._repo.update_validation_and_columns(
            dataset_id=dataset_id,
            status=next_status,
            total_consumers=int(analysis.quality_report["total_consumers"]),
            total_records=int(analysis.quality_report["total_records"]),
            validation_summary=analysis.validation_summary,
            quality_report=analysis.quality_report,
            processing_metadata=meta,
            columns_metadata=analysis.columns_metadata,
            settings=settings,
        )
        assert updated is not None
        return DatasetValidationResponse(
            dataset_id=updated.id,
            status=updated.status,
            validation_summary=updated.validation_summary,
            columns=updated.columns,
        )

    def configure_preprocessing(
        self,
        *,
        dataset_id: UUID,
        config: PreprocessingConfigRequest,
        settings: Settings,
    ) -> DatasetDetailResponse:
        self.get_dataset(dataset_id, settings)
        tmp_path = self._download_stored_csv_tempfile(dataset_id, settings)
        try:
            prep_result = preprocess_and_summarize_consumers_from_file(
                tmp_path,
                config=config,
                chunk_rows=settings.csv_chunk_rows,
            )
        except CsvFormatError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        finally:
            if not is_cached_dataset_path(tmp_path):
                tmp_path.unlink(missing_ok=True)

        updated = self._repo.save_preprocessing(
            dataset_id=dataset_id,
            preprocessing_config=config.model_dump(),
            preprocessing_summary=prep_result.preprocessing_summary,
            settings=settings,
        )
        assert updated is not None
        return updated

    def process_dataset(
        self,
        *,
        dataset_id: UUID,
        explicit_config: Optional[PreprocessingConfigRequest],
        settings: Settings,
    ) -> DatasetProcessResponse:
        existing = self.get_dataset(dataset_id, settings)
        if explicit_config is not None:
            config = explicit_config
        elif existing.preprocessing_config:
            config = PreprocessingConfigRequest.model_validate(existing.preprocessing_config)
        else:
            config = PreprocessingConfigRequest(
                missing_value_strategy="keep",
                batch_size=settings.dataset_batch_size,
            )

        batch_size = config.batch_size or settings.dataset_batch_size
        started_dt = datetime.now(timezone.utc)
        start_perf = time.perf_counter()

        meta = dict(existing.processing_metadata)
        meta["processing_started_at"] = started_dt.isoformat()
        meta["processing_completed_at"] = None
        meta["error_details"] = None
        self._repo.update_status(dataset_id, "processing", meta, settings=settings)

        tmp_path: Optional[Path] = None
        try:
            tmp_path = self._download_stored_csv_tempfile(dataset_id, settings)
            prep_result = preprocess_and_summarize_consumers_from_file(
                tmp_path,
                config=config,
                chunk_rows=settings.csv_chunk_rows,
            )

            elapsed = round(time.perf_counter() - start_perf, 4)
            completed_iso = datetime.now(timezone.utc).isoformat()
            meta.update(
                {
                    "processing_completed_at": completed_iso,
                    "total_processing_time_sec": elapsed,
                    "processed_consumers_count": len(prep_result.consumer_rows),
                    "rejected_records_count": len(prep_result.rejected_records),
                    "rejected_record_samples": prep_result.rejected_records[:25],
                    "error_details": None,
                }
            )

            inserted_count = self._repo.batch_upsert_consumers_and_complete(
                dataset_id=dataset_id,
                consumer_rows=prep_result.consumer_rows,
                batch_size=batch_size,
                preprocessing_config=config.model_dump(),
                preprocessing_summary=prep_result.preprocessing_summary,
                processing_metadata=meta,
                settings=settings,
            )
            meta["processed_consumers_count"] = inserted_count

            return DatasetProcessResponse(
                dataset_id=dataset_id,
                status="completed",
                processed_consumers=inserted_count,
                rejected_records=len(prep_result.rejected_records),
                total_processing_time_sec=elapsed,
                preprocessing_config=config.model_dump(),
                preprocessing_summary=prep_result.preprocessing_summary,
                processing_metadata=meta,
                message=f"Processed and stored {inserted_count:,} consumer records in PostgreSQL (batch size {batch_size}).",
            )
        except CsvFormatError as exc:
            elapsed = round(time.perf_counter() - start_perf, 4)
            meta["total_processing_time_sec"] = elapsed
            meta["error_details"] = str(exc)
            self._repo.update_status(dataset_id, "failed", meta, settings=settings)
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except HTTPException as exc:
            elapsed = round(time.perf_counter() - start_perf, 4)
            meta["total_processing_time_sec"] = elapsed
            meta["error_details"] = str(exc.detail)
            self._repo.update_status(dataset_id, "failed", meta, settings=settings)
            raise
        except Exception as exc:
            elapsed = round(time.perf_counter() - start_perf, 4)
            meta["total_processing_time_sec"] = elapsed
            meta["error_details"] = f"Processing failed ({type(exc).__name__})."
            self._repo.update_status(dataset_id, "failed", meta, settings=settings)
            logger.error("Dataset processing failed for %s: %s", dataset_id, type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Dataset processing failed and rolled back cleanly ({type(exc).__name__}).",
            ) from exc
        finally:
            if tmp_path is not None and not is_cached_dataset_path(tmp_path):
                tmp_path.unlink(missing_ok=True)

    def list_consumers(
        self,
        *,
        dataset_id: UUID,
        limit: int,
        offset: int,
        search: Optional[str],
        theft_flag: Optional[int],
        settings: Settings,
    ) -> PaginatedDatasetConsumersResponse:
        self.get_dataset(dataset_id, settings)
        items, total = self._repo.list_dataset_consumers(
            dataset_id=dataset_id,
            limit=limit,
            offset=offset,
            search=search,
            theft_flag=theft_flag,
            settings=settings,
        )
        return PaginatedDatasetConsumersResponse(
            dataset_id=dataset_id,
            items=items,
            total=total,
            limit=limit,
            offset=offset,
        )

    def delete_dataset(self, dataset_id: UUID, settings: Settings) -> DeleteDatasetResponse:
        try:
            storage_path = self._repo.delete_dataset_safely(dataset_id, settings=settings)
        except KeyError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Dataset not found.",
            ) from exc
        except DatasetDeleteRestrictedError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
            ) from exc

        storage_deleted = delete_dataset_object(storage_path, settings=settings)
        return DeleteDatasetResponse(
            dataset_id=dataset_id,
            deleted=True,
            storage_deleted=storage_deleted,
            message=(
                "Dataset, metadata, and private storage file deleted successfully."
                if storage_deleted
                else "Dataset metadata deleted from PostgreSQL; storage file cleanup queued/skipped."
            ),
        )

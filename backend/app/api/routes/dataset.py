from pathlib import Path
from typing import Optional
from uuid import UUID
from fastapi import APIRouter, Depends, File, Form, Query, UploadFile, status
from fastapi.responses import StreamingResponse

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile, require_roles
from app.integrations.storage import is_cached_dataset_path
from app.schemas.dataset import (
    DatasetDetailResponse,
    DatasetProcessRequest,
    DatasetProcessResponse,
    DatasetStatisticsResponse,
    DatasetStatus,
    DatasetValidationRequest,
    DatasetValidationResponse,
    DeleteDatasetResponse,
    PaginatedDatasetConsumersResponse,
    PaginatedDatasetsResponse,
    PreprocessingConfigRequest,
)
from app.schemas.profile import ProfileResponse
from app.services.dataset_service import DatasetService

router = APIRouter(prefix="/datasets", tags=["Datasets"])
_dataset_service = DatasetService()


@router.post(
    "/upload",
    response_model=DatasetDetailResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload and inspect an electricity consumption CSV dataset",
)
async def upload_dataset(
    file: UploadFile = File(...),
    name: Optional[str] = Form(default=None),
    acting_user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> DatasetDetailResponse:
    return await _dataset_service.upload_dataset(
        file=file,
        name=name,
        acting_user=acting_user,
        settings=settings,
    )


@router.get(
    "",
    response_model=PaginatedDatasetsResponse,
    summary="List uploaded datasets with pagination",
)
def list_datasets(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    status_filter: Optional[DatasetStatus] = Query(default=None, alias="status"),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> PaginatedDatasetsResponse:
    return _dataset_service.list_datasets(
        limit=limit,
        offset=offset,
        status_filter=status_filter,
        settings=settings,
    )


@router.get(
    "/{dataset_id}",
    response_model=DatasetDetailResponse,
    summary="Get dataset metadata, columns, quality, and processing details",
)
def get_dataset(
    dataset_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> DatasetDetailResponse:
    return _dataset_service.get_dataset(dataset_id, settings)


@router.get(
    "/{dataset_id}/validation",
    response_model=DatasetValidationResponse,
    summary="Retrieve SGCC validation summary for a dataset",
)
def get_dataset_validation(
    dataset_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> DatasetValidationResponse:
    return _dataset_service.get_validation(dataset_id, settings)


@router.get(
    "/{dataset_id}/statistics",
    response_model=DatasetStatisticsResponse,
    summary="Retrieve data quality report and preprocessing summary",
)
def get_dataset_statistics(
    dataset_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> DatasetStatisticsResponse:
    return _dataset_service.get_statistics(dataset_id, settings)


@router.get(
    "/{dataset_id}/quality",
    response_model=DatasetStatisticsResponse,
    summary="Retrieve dataset quality report (alias for statistics)",
)
def get_dataset_quality(
    dataset_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> DatasetStatisticsResponse:
    return _dataset_service.get_statistics(dataset_id, settings)


@router.get(
    "/{dataset_id}/download",
    summary="Download original CSV dataset from private storage (Admin & Analyst only)",
)
def download_dataset_csv(
    dataset_id: UUID,
    _user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    tmp_path, safe_name = _dataset_service.download_dataset_file(dataset_id, settings)

    def iter_file(path: Path):
        try:
            with path.open("rb") as fh:
                while chunk := fh.read(65536):
                    yield chunk
        finally:
            if not is_cached_dataset_path(path):
                path.unlink(missing_ok=True)

    return StreamingResponse(
        iter_file(tmp_path),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.post(
    "/{dataset_id}/validate",
    response_model=DatasetValidationResponse,
    summary="Run or re-run SGCC format validation on stored CSV",
)
def validate_dataset(
    dataset_id: UUID,
    payload: Optional[DatasetValidationRequest] = None,
    _user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> DatasetValidationResponse:
    return _dataset_service.validate_dataset(
        dataset_id=dataset_id,
        column_mapping=payload.column_mapping if payload else None,
        settings=settings,
    )


@router.post(
    "/{dataset_id}/preprocess",
    response_model=DatasetDetailResponse,
    summary="Configure and preview reproducible dataset preprocessing",
)
def preprocess_dataset(
    dataset_id: UUID,
    payload: PreprocessingConfigRequest,
    _user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> DatasetDetailResponse:
    return _dataset_service.configure_preprocessing(
        dataset_id=dataset_id,
        config=payload,
        settings=settings,
    )


@router.post(
    "/{dataset_id}/process",
    response_model=DatasetProcessResponse,
    summary="Execute preprocessing and batch-insert consumers into PostgreSQL",
)
def process_dataset(
    dataset_id: UUID,
    payload: Optional[DatasetProcessRequest] = None,
    _user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> DatasetProcessResponse:
    return _dataset_service.process_dataset(
        dataset_id=dataset_id,
        explicit_config=payload.preprocessing_config if payload else None,
        settings=settings,
    )


@router.get(
    "/{dataset_id}/consumers",
    response_model=PaginatedDatasetConsumersResponse,
    summary="List processed consumer records for a dataset",
)
def list_dataset_consumers(
    dataset_id: UUID,
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    search: Optional[str] = Query(default=None),
    theft_flag: Optional[int] = Query(default=None, ge=0, le=1),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> PaginatedDatasetConsumersResponse:
    return _dataset_service.list_consumers(
        dataset_id=dataset_id,
        limit=limit,
        offset=offset,
        search=search,
        theft_flag=theft_flag,
        settings=settings,
    )


@router.delete(
    "/{dataset_id}",
    response_model=DeleteDatasetResponse,
    summary="Delete an unreferenced dataset and clean up private storage",
)
def delete_dataset(
    dataset_id: UUID,
    _admin: ProfileResponse = Depends(require_roles("admin")),
    settings: Settings = Depends(get_settings),
) -> DeleteDatasetResponse:
    return _dataset_service.delete_dataset(dataset_id, settings)

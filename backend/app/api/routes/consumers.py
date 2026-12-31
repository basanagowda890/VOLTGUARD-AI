from pathlib import Path
from typing import Any, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile
from app.integrations.storage import (
    StorageOperationError,
    download_dataset_to_tempfile,
    get_or_cache_dataset_csv,
)
from app.ml.features import extract_consumer_series_from_csv
from app.repositories.analytics_repository import AnalyticsRepository
from app.schemas.profile import ProfileResponse

router = APIRouter(prefix="/consumers", tags=["Consumers"])
_repo = AnalyticsRepository()


@router.get("", summary="Paginated consumer directory with latest risk classification")
def list_consumers(
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    search: Optional[str] = Query(default=None),
    dataset_id: Optional[UUID] = Query(default=None),
    risk_level: Optional[str] = Query(default=None),
    predicted_label: Optional[str] = Query(default=None),
    sort_by: str = Query(default="consumer_number"),
    sort_dir: str = Query(default="asc"),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    items, total = _repo.list_consumers(
        limit=limit,
        offset=offset,
        search=search,
        dataset_id=dataset_id,
        risk_level=risk_level,
        predicted_label=predicted_label,
        sort_by=sort_by,
        sort_dir=sort_dir,
        settings=settings,
    )
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.get("/{consumer_id}", summary="Retrieve single consumer statistics, history, and location")
def get_consumer_detail(
    consumer_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    consumer = _repo.get_consumer_detail(consumer_id, settings=settings)
    if consumer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Consumer record not found.",
        )
    consumer.pop("storage_path", None)
    return consumer


@router.get("/{consumer_id}/consumption", summary="Extract historical daily, weekly, and monthly consumption series")
def get_consumer_consumption_series(
    consumer_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    consumer = _repo.get_consumer_detail(consumer_id, settings=settings)
    if consumer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Consumer record not found.",
        )

    storage_path = consumer.get("storage_path")
    series: dict[str, Any] = {
        "daily": [],
        "weekly": [],
        "monthly": [],
        "total_points": 0,
        "observed_points": 0,
        "baseline_avg_kwh": consumer.get("average_consumption") or 0.0,
    }
    source_note = "Historical daily consumption columns loaded from stored CSV."

    if storage_path:
        try:
            cached_path = get_or_cache_dataset_csv(
                str(storage_path),
                settings=settings,
                downloader=download_dataset_to_tempfile,
            )
            series = extract_consumer_series_from_csv(
                cached_path,
                str(consumer["consumer_number"]),
                chunk_rows=settings.csv_chunk_rows,
            )
        except StorageOperationError:
            source_note = "Original CSV file unavailable in storage; showing aggregate summary only."
    else:
        source_note = "No storage object attached to dataset; showing aggregate summary only."

    return {
        "consumer_id": str(consumer["id"]),
        "consumer_number": consumer["consumer_number"],
        "dataset_id": str(consumer["dataset_id"]),
        "dataset_name": consumer["dataset_name"],
        "aggregate_stats": {
            "average_consumption": consumer["average_consumption"],
            "total_consumption": consumer["total_consumption"],
            "minimum_consumption": consumer["minimum_consumption"],
            "maximum_consumption": consumer["maximum_consumption"],
            "missing_values_count": consumer["missing_values_count"],
        },
        "source_note": source_note,
        **series,
    }


@router.get("/{consumer_id}/history", summary="Retrieve detection history for a consumer")
def get_consumer_detection_history(
    consumer_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    consumer = _repo.get_consumer_detail(consumer_id, settings=settings)
    if consumer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Consumer record not found.",
        )
    return {
        "consumer_id": str(consumer["id"]),
        "consumer_number": consumer["consumer_number"],
        "items": consumer.get("detection_history", []),
    }

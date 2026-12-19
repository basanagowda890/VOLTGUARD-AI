from typing import Any, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile, require_roles
from app.ml.model_loader import get_available_model_files
from app.repositories.workflow_repository import WorkflowRepository
from app.schemas.domain import PredictDetectionRequest, RunDetectionRequest
from app.schemas.profile import ProfileResponse
from app.services.detection_service import DetectionService

router = APIRouter(prefix="/detection", tags=["AI Detection"])
_service = DetectionService()
_workflow_repo = WorkflowRepository()


@router.post("/run", summary="Train/fit ML model and run detection on a processed dataset (Admin & Analyst only)")
def run_detection(
    payload: RunDetectionRequest,
    acting_user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return _service.run_detection(
        payload=payload,
        acting_user=acting_user,
        settings=settings,
    )


@router.post("/predict", summary="Run reusable inference using an existing saved .joblib model (Admin & Analyst only)")
def predict_with_saved_model(
    payload: PredictDetectionRequest,
    acting_user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return _service.predict_with_saved_model(
        payload=payload,
        acting_user=acting_user,
        settings=settings,
    )


@router.get("/runs", summary="List historical AI detection runs")
def list_detection_runs(
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    dataset_id: Optional[UUID] = Query(default=None),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    items, total = _workflow_repo.list_detection_runs(
        limit=limit,
        offset=offset,
        dataset_id=dataset_id,
        settings=settings,
    )
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.get("/runs/{run_id}", summary="Get single detection run summary")
def get_detection_run(
    run_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    run = _workflow_repo.get_detection_run(run_id, settings=settings)
    if run is None:
        raise HTTPException(status_code=404, detail="Detection run not found.")
    return run


@router.get("/results", summary="List consumer-level detection results with filters")
def list_detection_results(
    limit: int = Query(default=30, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    run_id: Optional[UUID] = Query(default=None),
    dataset_id: Optional[UUID] = Query(default=None),
    consumer_id: Optional[UUID] = Query(default=None),
    risk_level: Optional[str] = Query(default=None),
    predicted_label: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    items, total = _workflow_repo.list_detection_results(
        limit=limit,
        offset=offset,
        run_id=run_id,
        dataset_id=dataset_id,
        consumer_id=consumer_id,
        risk_level=risk_level,
        predicted_label=predicted_label,
        search=search,
        settings=settings,
    )
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.get("/results/{result_id}", summary="Get single detection result with feature explanation")
def get_detection_result(
    result_id: UUID,
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    res = _workflow_repo.get_detection_result(result_id, settings=settings)
    if res is None:
        raise HTTPException(status_code=404, detail="Detection result not found.")
    return res


@router.get("/models", summary="List supported ML algorithms and persisted trained model versions")
def list_detection_models(
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    catalog = _workflow_repo.list_models_and_evaluations(settings=settings)
    return {
        "supported_algorithms": [
            {
                "id": "isolation_forest",
                "name": "Isolation Forest",
                "category": "Unsupervised Anomaly Detection",
                "requires_labels": False,
                "description": "Isolates anomalous historical consumption profiles across multi-feature splits without requiring theft labels.",
            },
            {
                "id": "local_outlier_factor",
                "name": "Local Outlier Factor (LOF)",
                "category": "Unsupervised Density Anomaly Detection",
                "requires_labels": False,
                "description": "Measures local density deviation relative to peer consumer profiles. Supports fit_predict or novelty mode.",
            },
            {
                "id": "random_forest",
                "name": "Random Forest Classifier",
                "category": "Supervised Classification",
                "requires_labels": True,
                "description": "Trains and evaluates on held-out stratified splits strictly when genuine 2-class FLAG labels exist.",
            },
            {
                "id": "xgboost",
                "name": "XGBoost Classifier",
                "category": "Supervised Gradient Boosting",
                "requires_labels": True,
                "description": "Class-weighted gradient boosted decision trees trained & evaluated strictly on genuine labelled datasets.",
            },
        ],
        "model_versions": catalog["models"],
        "artifact_files": get_available_model_files(),
    }

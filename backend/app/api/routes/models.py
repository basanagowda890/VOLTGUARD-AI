from typing import Any
from fastapi import APIRouter, Depends

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile
from app.repositories.workflow_repository import WorkflowRepository
from app.schemas.profile import ProfileResponse

router = APIRouter(prefix="/models", tags=["Model Performance"])
_workflow_repo = WorkflowRepository()


@router.get("", summary="List model versions and genuine evaluation metrics")
def list_models(
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return _workflow_repo.list_models_and_evaluations(settings=settings)


@router.get("/performance", summary="Retrieve model performance metrics for all trained runs")
def get_model_performance(
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return _workflow_repo.list_models_and_evaluations(settings=settings)


@router.get("/comparison", summary="Compare recorded model evaluations side by side")
def get_model_comparison(
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return _workflow_repo.list_models_and_evaluations(settings=settings)

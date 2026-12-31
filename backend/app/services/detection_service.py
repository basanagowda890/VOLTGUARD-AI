from pathlib import Path
import time
from typing import Any, Optional
from uuid import UUID

import joblib
from fastapi import HTTPException, status

from app.core.config import Settings
from app.core.logging import logger
from app.integrations.storage import (
    StorageOperationError,
    download_dataset_to_tempfile,
    get_feature_cache_path,
    get_or_cache_dataset_csv,
    is_cached_dataset_path,
)
from app.ml.anomaly_detection.detectors import (
    run_isolation_forest,
    run_local_outlier_factor,
)
from app.ml.classification.supervised import run_supervised_classifier
from app.ml.features import (
    ExtractedFeatureMatrix,
    extract_features_from_consumer_records,
    extract_features_from_csv_file,
)
from app.ml.model_loader import TRAINED_MODELS_DIR, score_with_loaded_artifact
from app.repositories.dataset_repository import DatasetRepository
from app.repositories.workflow_repository import WorkflowRepository
from app.schemas.domain import PredictDetectionRequest, RunDetectionRequest
from app.schemas.profile import ProfileResponse

ALGORITHM_DISPLAY_NAMES: dict[str, str] = {
    "isolation_forest": "Isolation Forest Anomaly Detector",
    "local_outlier_factor": "Local Outlier Factor (LOF)",
    "random_forest": "Random Forest Classifier",
    "xgboost": "XGBoost Classifier",
}


class DetectionService:
    """Orchestrates real ML training/fitting, saved-model inference, and PostgreSQL persistence."""

    def __init__(
        self,
        dataset_repo: DatasetRepository | None = None,
        workflow_repo: WorkflowRepository | None = None,
    ) -> None:
        self._dataset_repo = dataset_repo or DatasetRepository()
        self._workflow_repo = workflow_repo or WorkflowRepository()

    def _ensure_dataset_has_consumers(self, *, dataset: Any, dataset_id: UUID, settings: Settings) -> None:
        if dataset.status == "completed" and (dataset.total_consumers or 0) > 0:
            return
        sample_items, total_consumers = self._dataset_repo.list_dataset_consumers(
            dataset_id=dataset_id,
            limit=1,
            offset=0,
            settings=settings,
        )
        if total_consumers == 0 or not sample_items:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Dataset has no processed consumer records yet. Process the dataset first.",
            )

    def load_dataset_features(
        self,
        *,
        dataset_id: UUID,
        missing_strategy: str,
        consumer_records: Optional[list[dict[str, Any]]],
        settings: Settings,
    ) -> ExtractedFeatureMatrix:
        storage_path = self._dataset_repo.get_storage_path(dataset_id, settings=settings)
        tmp_path: Optional[Path] = None
        if storage_path:
            try:
                tmp_path = get_or_cache_dataset_csv(
                    storage_path,
                    settings=settings,
                    downloader=download_dataset_to_tempfile,
                )
                csv_size = tmp_path.stat().st_size if tmp_path.exists() else -1
                if is_cached_dataset_path(tmp_path) and csv_size > 0:
                    feat_cache_path = get_feature_cache_path(tmp_path, missing_strategy)
                    if feat_cache_path.exists():
                        try:
                            cached_payload = joblib.load(feat_cache_path)
                            if (
                                isinstance(cached_payload, dict)
                                and cached_payload.get("source_size") == csv_size
                                and isinstance(cached_payload.get("matrix"), ExtractedFeatureMatrix)
                            ):
                                return cached_payload["matrix"]
                        except Exception:
                            feat_cache_path.unlink(missing_ok=True)

                matrix = extract_features_from_csv_file(
                    tmp_path,
                    missing_strategy=missing_strategy,
                    chunk_rows=settings.csv_chunk_rows,
                )
                if is_cached_dataset_path(tmp_path) and csv_size > 0:
                    try:
                        feat_cache_path = get_feature_cache_path(tmp_path, missing_strategy)
                        joblib.dump(
                            {"source_size": csv_size, "matrix": matrix},
                            feat_cache_path,
                            compress=3,
                        )
                    except Exception as cache_exc:
                        logger.warning(
                            "Could not write extracted feature cache for dataset %s (%s).",
                            dataset_id,
                            type(cache_exc).__name__,
                        )
                return matrix
            except StorageOperationError as exc:
                logger.warning(
                    "Stored CSV unavailable for dataset %s (%s); falling back to processed consumer aggregates.",
                    dataset_id,
                    type(exc).__name__,
                )
            finally:
                if tmp_path is not None and not is_cached_dataset_path(tmp_path):
                    tmp_path.unlink(missing_ok=True)

        records = consumer_records
        if records is None:
            consumer_items, _ = self._dataset_repo.list_dataset_consumers(
                dataset_id=dataset_id,
                limit=100000,
                offset=0,
                settings=settings,
            )
            records = [item.model_dump() for item in consumer_items]
        return extract_features_from_consumer_records(records)

    @staticmethod
    def _build_risk_breakdown(results: list[dict[str, Any]]) -> dict[str, int]:
        counts = {"low": 0, "medium": 0, "high": 0, "critical": 0}
        for item in results:
            tier = str(item.get("risk_level", "low"))
            if tier in counts:
                counts[tier] += 1
        return counts

    def run_detection(
        self,
        *,
        payload: RunDetectionRequest,
        acting_user: ProfileResponse,
        settings: Settings,
        pre_extracted: Optional[ExtractedFeatureMatrix] = None,
    ) -> dict[str, Any]:
        dataset = self._dataset_repo.get_dataset_by_id(payload.dataset_id, settings=settings)
        if dataset is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Dataset not found.",
            )

        if self._workflow_repo.has_active_detection_run(
            dataset_id=payload.dataset_id,
            algorithm=payload.algorithm,
            settings=settings,
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A detection run with this algorithm is already in progress for the selected dataset.",
            )

        self._ensure_dataset_has_consumers(
            dataset=dataset,
            dataset_id=payload.dataset_id,
            settings=settings,
        )

        prep_cfg = dataset.preprocessing_config or {}
        missing_strategy = str(prep_cfg.get("missing_value_strategy") or "median")
        if missing_strategy == "keep":
            missing_strategy = "median"

        display_name = ALGORITHM_DISPLAY_NAMES.get(payload.algorithm, payload.algorithm)
        next_version = self._workflow_repo.get_next_model_version(display_name, settings=settings)
        params_payload = payload.model_dump(mode="json")

        run_id = self._workflow_repo.create_detection_run_started(
            dataset_id=payload.dataset_id,
            algorithm=payload.algorithm,
            parameters=params_payload,
            created_by=acting_user.id,
            settings=settings,
        )

        started = time.perf_counter()
        try:
            extracted = (
                pre_extracted
                if pre_extracted is not None
                else self.load_dataset_features(
                    dataset_id=payload.dataset_id,
                    missing_strategy=missing_strategy,
                    consumer_records=None,
                    settings=settings,
                )
            )

            if payload.algorithm == "isolation_forest":
                ml_output = run_isolation_forest(
                    feature_df=extracted.feature_df,
                    consumer_ids=extracted.consumer_numbers,
                    parameters=params_payload,
                    model_dir=TRAINED_MODELS_DIR,
                    training_dataset_id=str(payload.dataset_id),
                    model_version=next_version,
                    theft_flags=extracted.theft_flags,
                )
            elif payload.algorithm == "local_outlier_factor":
                ml_output = run_local_outlier_factor(
                    feature_df=extracted.feature_df,
                    consumer_ids=extracted.consumer_numbers,
                    parameters=params_payload,
                    model_dir=TRAINED_MODELS_DIR,
                    training_dataset_id=str(payload.dataset_id),
                    model_version=next_version,
                    theft_flags=extracted.theft_flags,
                )
            elif payload.algorithm in {"random_forest", "xgboost"}:
                ml_output = run_supervised_classifier(
                    algorithm=payload.algorithm,
                    feature_df=extracted.feature_df,
                    theft_flags=extracted.theft_flags,
                    consumer_ids=extracted.consumer_numbers,
                    parameters=params_payload,
                    model_dir=TRAINED_MODELS_DIR,
                    training_dataset_id=str(payload.dataset_id),
                    model_version=next_version,
                )
            else:
                raise ValueError(f"Unsupported algorithm '{payload.algorithm}'.")

            elapsed = round(time.perf_counter() - started, 4)
            summary = {
                "dataset_name": dataset.name,
                "mode": "train_and_detect",
                "feature_extraction_note": extracted.supported_features_note,
                "risk_breakdown": self._build_risk_breakdown(ml_output["results"]),
                "metrics": ml_output.get("metrics"),
                "evaluation_details": ml_output.get("evaluation_details"),
                "advisory": (
                    "Suspicious detections indicate consumption anomalies requiring human review, "
                    "not proof of electricity theft."
                ),
            }

            saved_run = self._workflow_repo.save_detection_artifacts_and_results(
                run_id=run_id,
                dataset_id=payload.dataset_id,
                model_name=ml_output["model_name"],
                algorithm=ml_output["algorithm"],
                is_supervised=bool(ml_output["is_supervised"]),
                artifact_filename=ml_output["artifact_filename"],
                hyperparameters=ml_output["hyperparameters"],
                feature_names=ml_output["feature_names"],
                metrics=ml_output.get("metrics"),
                evaluation_details=ml_output.get("evaluation_details", {}),
                scored_results=ml_output["results"],
                execution_time=elapsed,
                summary=summary,
                version_str=next_version,
                batch_size=settings.dataset_batch_size,
                settings=settings,
            )

            return {
                **saved_run,
                "dataset_name": dataset.name,
                "model_name": ml_output["model_name"],
                "artifact_filename": ml_output["artifact_filename"],
                "metrics": ml_output.get("metrics"),
                "evaluation_details": ml_output.get("evaluation_details"),
            }
        except ValueError as exc:
            elapsed = round(time.perf_counter() - started, 4)
            self._workflow_repo.mark_detection_run_failed(
                run_id=run_id,
                error_details=str(exc),
                execution_time=elapsed,
                settings=settings,
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except HTTPException as exc:
            elapsed = round(time.perf_counter() - started, 4)
            self._workflow_repo.mark_detection_run_failed(
                run_id=run_id,
                error_details=str(exc.detail),
                execution_time=elapsed,
                settings=settings,
            )
            raise
        except Exception as exc:
            elapsed = round(time.perf_counter() - started, 4)
            self._workflow_repo.mark_detection_run_failed(
                run_id=run_id,
                error_details=f"Detection execution failed ({type(exc).__name__}).",
                execution_time=elapsed,
                settings=settings,
            )
            logger.error("Detection run %s failed: %s", run_id, type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"AI detection failed cleanly ({type(exc).__name__}).",
            ) from exc

    def predict_with_saved_model(
        self,
        *,
        payload: PredictDetectionRequest,
        acting_user: ProfileResponse,
        settings: Settings,
        pre_extracted: Optional[ExtractedFeatureMatrix] = None,
    ) -> dict[str, Any]:
        dataset = self._dataset_repo.get_dataset_by_id(payload.dataset_id, settings=settings)
        if dataset is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found.")

        model_ver = self._workflow_repo.get_model_version(payload.model_version_id, settings=settings)
        if model_ver is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Saved model version not found.")

        artifact_filename = str(model_ver.get("model_file_path") or "")
        if not artifact_filename:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected model version does not have a saved .joblib artifact.",
            )

        self._ensure_dataset_has_consumers(
            dataset=dataset,
            dataset_id=payload.dataset_id,
            settings=settings,
        )

        algorithm = str(model_ver["algorithm"])
        if self._workflow_repo.has_active_detection_run(
            dataset_id=payload.dataset_id,
            algorithm=algorithm,
            settings=settings,
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A detection run with this algorithm is already in progress on the selected dataset.",
            )

        params_payload = {
            **payload.model_dump(mode="json"),
            "mode": "saved_model_inference",
            "artifact_filename": artifact_filename,
        }
        run_id = self._workflow_repo.create_detection_run_started(
            dataset_id=payload.dataset_id,
            algorithm=algorithm,
            parameters=params_payload,
            created_by=acting_user.id,
            settings=settings,
        )

        started = time.perf_counter()
        try:
            prep_cfg = dataset.preprocessing_config or {}
            missing_strategy = str(prep_cfg.get("missing_value_strategy") or "median")
            if missing_strategy == "keep":
                missing_strategy = "median"

            extracted = (
                pre_extracted
                if pre_extracted is not None
                else self.load_dataset_features(
                    dataset_id=payload.dataset_id,
                    missing_strategy=missing_strategy,
                    consumer_records=None,
                    settings=settings,
                )
            )

            ml_output = score_with_loaded_artifact(
                artifact_filename=artifact_filename,
                feature_df=extracted.feature_df,
                consumer_ids=extracted.consumer_numbers,
                risk_threshold_override=payload.risk_threshold,
            )

            elapsed = round(time.perf_counter() - started, 4)
            summary = {
                "dataset_name": dataset.name,
                "mode": "saved_model_inference",
                "reused_artifact": artifact_filename,
                "feature_extraction_note": extracted.supported_features_note,
                "risk_breakdown": self._build_risk_breakdown(ml_output["results"]),
                "evaluation_details": ml_output["evaluation_details"],
                "advisory": (
                    "Suspicious detections indicate consumption anomalies requiring human review, "
                    "not proof of electricity theft."
                ),
            }

            saved_run = self._workflow_repo.save_inference_results_for_existing_model(
                run_id=run_id,
                dataset_id=payload.dataset_id,
                model_version_id=payload.model_version_id,
                model_version_str=str(model_ver["version"]),
                algorithm=algorithm,
                scored_results=ml_output["results"],
                execution_time=elapsed,
                summary=summary,
                batch_size=settings.dataset_batch_size,
                settings=settings,
            )
            return {
                **saved_run,
                "dataset_name": dataset.name,
                "model_name": str(model_ver["model_name"]),
                "artifact_filename": artifact_filename,
                "evaluation_details": ml_output["evaluation_details"],
            }
        except (ValueError, FileNotFoundError) as exc:
            elapsed = round(time.perf_counter() - started, 4)
            self._workflow_repo.mark_detection_run_failed(
                run_id=run_id,
                error_details=str(exc),
                execution_time=elapsed,
                settings=settings,
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except Exception as exc:
            elapsed = round(time.perf_counter() - started, 4)
            self._workflow_repo.mark_detection_run_failed(
                run_id=run_id,
                error_details=f"Saved-model inference failed ({type(exc).__name__}).",
                execution_time=elapsed,
                settings=settings,
            )
            logger.error("Saved-model prediction %s failed: %s", run_id, type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Saved-model prediction failed cleanly ({type(exc).__name__}).",
            ) from exc

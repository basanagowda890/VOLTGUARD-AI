from pathlib import Path
from typing import Any, Optional

import joblib
import numpy as np
import pandas as pd

from app.ml.anomaly_detection.detectors import normalize_unsupervised_scores
from app.ml.features import build_feature_explanation, score_to_risk_level

TRAINED_MODELS_DIR = Path(__file__).resolve().parents[2] / "trained_models"


def get_available_model_files() -> list[str]:
    """List exported .joblib model artifacts present in backend/trained_models."""
    if not TRAINED_MODELS_DIR.exists():
        return []
    return sorted(
        p.name
        for p in TRAINED_MODELS_DIR.iterdir()
        if p.is_file() and p.name != ".gitkeep" and p.suffix == ".joblib"
    )


def resolve_model_path(filename: str) -> Optional[Path]:
    """Resolve a filename safely inside TRAINED_MODELS_DIR, blocking path traversal."""
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        return None
    candidate = (TRAINED_MODELS_DIR / filename).resolve()
    root = TRAINED_MODELS_DIR.resolve()
    if candidate.parent != root:
        return None
    return candidate if candidate.exists() and candidate.is_file() else None


def load_model_artifact(filename: str) -> dict[str, Any]:
    """Load and validate a serialized joblib model bundle from backend/trained_models."""
    model_path = resolve_model_path(filename)
    if model_path is None:
        raise FileNotFoundError(f"Saved model artifact '{filename}' was not found in trained_models.")

    bundle = joblib.load(model_path)
    if not isinstance(bundle, dict) or "model" not in bundle or "feature_names" not in bundle:
        raise ValueError(f"Saved artifact '{filename}' is corrupt or missing required model metadata.")
    return bundle


def score_with_loaded_artifact(
    *,
    artifact_filename: str,
    feature_df: pd.DataFrame,
    consumer_ids: list[str],
    risk_threshold_override: Optional[float] = None,
) -> dict[str, Any]:
    """
    Validate feature compatibility and run saved-model inference cleanly without retraining.
    """
    bundle = load_model_artifact(artifact_filename)

    algorithm = str(bundle.get("algorithm") or "unknown")
    is_supervised = bool(bundle.get("is_supervised", False))
    supports_future = bool(bundle.get("supports_future_inference", True))
    if not supports_future:
        raise ValueError(
            f"Saved model '{artifact_filename}' ({algorithm}) was fitted with novelty=False and cannot predict on unseen batches. Train with novelty=True."
        )

    required_features: list[str] = list(bundle["feature_names"])
    missing_features = [col for col in required_features if col not in feature_df.columns]
    if missing_features:
        raise ValueError(
            f"Dataset is incompatible with saved model '{artifact_filename}': missing required feature column(s) {', '.join(missing_features)}."
        )

    X_df = feature_df[required_features]
    X_np = X_df.to_numpy(dtype=float)
    if not np.all(np.isfinite(X_np)):
        raise ValueError("Input features contain non-finite NaN or Inf values.")

    scaler = bundle.get("scaler")
    X_scaled = scaler.transform(X_np) if scaler is not None else X_np
    clf = bundle["model"]

    hyperparams = dict(bundle.get("hyperparameters") or {})
    default_threshold = float(hyperparams.get("risk_threshold", 0.50 if is_supervised else 0.65))
    risk_threshold = float(risk_threshold_override) if risk_threshold_override is not None else default_threshold

    if is_supervised:
        scores = clf.predict_proba(X_scaled)[:, 1]
        raw_preds = np.where(scores >= risk_threshold, 1, 0)
    else:
        raw_preds = clf.predict(X_scaled)  # -1 outlier, 1 inlier
        raw_strength = -clf.decision_function(X_scaled)
        cal = bundle.get("score_calibration") or {}
        scores, _, _ = normalize_unsupervised_scores(
            raw_strength,
            min_raw=cal.get("min_raw"),
            max_raw=cal.get("max_raw"),
        )

    cohort_means = dict(bundle.get("cohort_means") or {c: float(np.mean(X_df[c])) for c in required_features})
    cohort_stds = dict(bundle.get("cohort_stds") or {c: float(np.std(X_df[c])) for c in required_features})
    feature_importances = bundle.get("feature_importances") if is_supervised else None

    results: list[dict[str, Any]] = []
    suspicious_count = 0
    for idx, cid in enumerate(consumer_ids):
        score = round(float(scores[idx]), 5)
        is_flagged = bool(score >= risk_threshold) if is_supervised else bool(raw_preds[idx] == -1 or score >= risk_threshold)
        predicted_label = "suspicious_requires_review" if is_flagged else "normal"
        if is_flagged:
            suspicious_count += 1
        risk_level = score_to_risk_level(score, risk_threshold=risk_threshold)

        row_dict = {col: float(X_np[idx, c_i]) for c_i, col in enumerate(required_features)}
        explanation = build_feature_explanation(
            feature_values=row_dict,
            feature_names=required_features,
            cohort_means=cohort_means,
            cohort_stds=cohort_stds,
            model_importances=feature_importances,
            predicted_label=predicted_label,
            risk_level=risk_level,
            score=score,
        )
        results.append(
            {
                "consumer_number": cid,
                "anomaly_score": score,
                "risk_level": risk_level,
                "predicted_label": predicted_label,
                "explanation": explanation,
            }
        )

    return {
        "algorithm": algorithm,
        "model_name": str(bundle.get("model_name") or algorithm),
        "model_version": str(bundle.get("model_version") or "v1.0"),
        "is_supervised": is_supervised,
        "artifact_filename": artifact_filename,
        "feature_names": required_features,
        "hyperparameters": {**hyperparams, "risk_threshold": risk_threshold},
        "results": results,
        "suspicious_count": suspicious_count,
        "evaluation_details": {
            "evaluation_type": "saved_model_inference",
            "reused_without_retraining": True,
            "source_training_dataset_id": bundle.get("training_dataset_id"),
            "source_trained_at": bundle.get("trained_at"),
            "total_samples": len(consumer_ids),
            "flagged_suspicious": suspicious_count,
        },
    }

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
from uuid import uuid4

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.metrics import (
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.neighbors import LocalOutlierFactor
from sklearn.preprocessing import StandardScaler

from app.ml.features import build_feature_explanation, score_to_risk_level


def normalize_unsupervised_scores(
    raw_outlier_strength: np.ndarray,
    *,
    min_raw: Optional[float] = None,
    max_raw: Optional[float] = None,
) -> tuple[np.ndarray, float, float]:
    """
    Map arbitrary continuous outlierness scores (higher = more anomalous) onto [0.0, 1.0].
    Accepts optional calibration bounds (min_raw, max_raw) so saved-model inference matches
    the training cohort scale cleanly.
    """
    if len(raw_outlier_strength) == 0:
        return np.array([], dtype=float), 0.0, 1.0
    lo = float(np.min(raw_outlier_strength)) if min_raw is None else float(min_raw)
    hi = float(np.max(raw_outlier_strength)) if max_raw is None else float(max_raw)
    if abs(hi - lo) < 1e-9:
        return np.full(len(raw_outlier_strength), 0.15, dtype=float), lo, hi + 1e-6
    scaled = (raw_outlier_strength - lo) / (hi - lo)
    return np.clip(scaled, 0.0, 1.0), lo, hi


def _build_post_hoc_reference_eval(
    *,
    scores: np.ndarray,
    flagged_mask: np.ndarray,
    theft_flags: Optional[list[Optional[int]]],
) -> Optional[dict[str, Any]]:
    """
    Compare unsupervised anomaly predictions against genuine FLAG labels AFTER fitting strictly
    as post-training reference diagnostics. Never leaks labels into model fitting and never claims
    supervised accuracy.
    """
    if not theft_flags:
        return None
    labeled_idx = [i for i, v in enumerate(theft_flags) if v in (0, 1)]
    if len(labeled_idx) < 10:
        return None

    y_true = np.array([int(theft_flags[i]) for i in labeled_idx], dtype=int)
    if len(np.unique(y_true)) < 2:
        return None

    y_pred = flagged_mask[labeled_idx].astype(int)
    y_score = scores[labeled_idx]
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()

    return {
        "evaluation_mode": "post_hoc_reference_only",
        "labeled_samples": int(len(labeled_idx)),
        "theft_labeled_count": int(np.sum(y_true == 1)),
        "flagged_precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 5),
        "flagged_recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 5),
        "flagged_f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 5),
        "roc_auc_against_flags": round(float(roc_auc_score(y_true, y_score)), 5),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
        "limitation": (
            "Unsupervised anomaly models optimize geometric/density isolation without theft labels; "
            "high-consumption benign outliers can raise false positives and score thresholds require domain tuning."
        ),
    }


def _score_rows_and_explanations(
    *,
    feature_df: pd.DataFrame,
    feature_names: list[str],
    consumer_ids: list[str],
    scores: np.ndarray,
    preds: np.ndarray,
    risk_threshold: float,
    cohort_means: dict[str, float],
    cohort_stds: dict[str, float],
) -> tuple[list[dict[str, Any]], int]:
    rows_np = feature_df[feature_names].to_numpy(dtype=float)
    results: list[dict[str, Any]] = []
    suspicious_count = 0

    for idx, cid in enumerate(consumer_ids):
        score = round(float(scores[idx]), 5)
        is_flagged = bool(preds[idx] == -1 or score >= risk_threshold)
        predicted_label = "suspicious_requires_review" if is_flagged else "normal"
        if is_flagged:
            suspicious_count += 1
        risk_level = score_to_risk_level(score, risk_threshold=risk_threshold)

        row_dict = {col: float(rows_np[idx, c_i]) for c_i, col in enumerate(feature_names)}
        explanation = build_feature_explanation(
            feature_values=row_dict,
            feature_names=feature_names,
            cohort_means=cohort_means,
            cohort_stds=cohort_stds,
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
    return results, suspicious_count


def run_isolation_forest(
    *,
    feature_df: pd.DataFrame,
    consumer_ids: list[str],
    parameters: dict[str, Any],
    model_dir: Path,
    training_dataset_id: Optional[str] = None,
    model_version: str = "v1.0",
    theft_flags: Optional[list[Optional[int]]] = None,
) -> dict[str, Any]:
    """Fit Isolation Forest on scaled consumption features (unsupervised), score consumers, and persist .joblib."""
    feature_names = list(feature_df.columns)
    X = feature_df.to_numpy(dtype=float)

    n_estimators = int(parameters.get("n_estimators", 150))
    contamination_raw = float(parameters.get("contamination", 0.08))
    contamination = min(0.49, max(0.005, contamination_raw))
    random_state = int(parameters.get("random_state", 42))
    risk_threshold = float(parameters.get("risk_threshold", 0.65))

    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)

    clf = IsolationForest(
        n_estimators=n_estimators,
        contamination=contamination,
        random_state=random_state,
        n_jobs=-1,
    )
    preds = clf.fit_predict(X_scaled)
    raw_strength = -clf.decision_function(X_scaled)
    scores, cal_min, cal_max = normalize_unsupervised_scores(raw_strength)

    cohort_means = {col: float(np.mean(feature_df[col])) for col in feature_names}
    cohort_stds = {col: float(np.std(feature_df[col])) for col in feature_names}

    trained_at = datetime.now(timezone.utc).isoformat()
    model_dir.mkdir(parents=True, exist_ok=True)
    ts_slug = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    artifact_name = f"isolation_forest_{model_version}_{ts_slug}_{uuid4().hex[:6]}.joblib"
    hyperparameters = {
        "n_estimators": n_estimators,
        "contamination": contamination,
        "random_state": random_state,
        "risk_threshold": risk_threshold,
    }

    joblib.dump(
        {
            "algorithm": "isolation_forest",
            "model_name": "Isolation Forest Anomaly Detector",
            "is_supervised": False,
            "supports_future_inference": True,
            "model_version": model_version,
            "training_dataset_id": training_dataset_id,
            "trained_at": trained_at,
            "hyperparameters": hyperparameters,
            "scaler": scaler,
            "model": clf,
            "feature_names": feature_names,
            "cohort_means": cohort_means,
            "cohort_stds": cohort_stds,
            "score_calibration": {"min_raw": cal_min, "max_raw": cal_max},
        },
        model_dir / artifact_name,
    )

    results, suspicious_count = _score_rows_and_explanations(
        feature_df=feature_df,
        feature_names=feature_names,
        consumer_ids=consumer_ids,
        scores=scores,
        preds=preds,
        risk_threshold=risk_threshold,
        cohort_means=cohort_means,
        cohort_stds=cohort_stds,
    )

    flagged_mask = (preds == -1) | (scores >= risk_threshold)
    post_hoc = _build_post_hoc_reference_eval(
        scores=scores,
        flagged_mask=flagged_mask,
        theft_flags=theft_flags,
    )

    evaluation_details: dict[str, Any] = {
        "evaluation_type": "unsupervised_anomaly_detection",
        "is_supervised": False,
        "note": (
            "Unsupervised Isolation Forest — fitted purely on consumption features without theft_flag. "
            "Supervised accuracy is omitted; review anomaly rate, score percentiles, and post-hoc flag diagnostics."
        ),
        "total_samples": len(consumer_ids),
        "flagged_outliers": suspicious_count,
        "anomaly_rate_pct": round((suspicious_count / max(1, len(consumer_ids))) * 100.0, 3),
        "outlier_rate_pct": round((suspicious_count / max(1, len(consumer_ids))) * 100.0, 3),
        "mean_anomaly_score": round(float(np.mean(scores)), 5),
        "median_anomaly_score": round(float(np.median(scores)), 5),
        "p90_anomaly_score": round(float(np.percentile(scores, 90)), 5),
        "p95_anomaly_score": round(float(np.percentile(scores, 95)), 5),
        "max_anomaly_score": round(float(np.max(scores)), 5),
    }
    if post_hoc is not None:
        evaluation_details["post_hoc_label_comparison"] = post_hoc

    return {
        "algorithm": "isolation_forest",
        "model_name": "Isolation Forest Anomaly Detector",
        "is_supervised": False,
        "model_version": model_version,
        "artifact_filename": artifact_name,
        "feature_names": feature_names,
        "hyperparameters": hyperparameters,
        "results": results,
        "suspicious_count": suspicious_count,
        "evaluation_details": evaluation_details,
    }


def run_local_outlier_factor(
    *,
    feature_df: pd.DataFrame,
    consumer_ids: list[str],
    parameters: dict[str, Any],
    model_dir: Path,
    training_dataset_id: Optional[str] = None,
    model_version: str = "v1.0",
    theft_flags: Optional[list[Optional[int]]] = None,
) -> dict[str, Any]:
    """
    Execute Local Outlier Factor (LOF) purely on consumption features.
    Distinguishes novelty=True (reusable detector saved for future unseen cohorts) from
    novelty=False (fit_predict cohort scoring only).
    """
    feature_names = list(feature_df.columns)
    X = feature_df.to_numpy(dtype=float)
    n_samples = len(X)
    if n_samples < 3:
        raise ValueError("Local Outlier Factor requires at least 3 consumer records.")

    requested_neighbors = int(parameters.get("n_neighbors", 20))
    n_neighbors = max(2, min(requested_neighbors, n_samples - 1))
    contamination = min(0.49, max(0.005, float(parameters.get("contamination", 0.08))))
    novelty_mode = bool(parameters.get("novelty", True))
    risk_threshold = float(parameters.get("risk_threshold", 0.65))

    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)

    if novelty_mode:
        clf = LocalOutlierFactor(
            n_neighbors=n_neighbors,
            contamination=contamination,
            novelty=True,
            n_jobs=-1,
        )
        clf.fit(X_scaled)
        preds = clf.predict(X_scaled)
        raw_strength = -clf.decision_function(X_scaled)
    else:
        clf = LocalOutlierFactor(
            n_neighbors=n_neighbors,
            contamination=contamination,
            novelty=False,
            n_jobs=-1,
        )
        preds = clf.fit_predict(X_scaled)
        raw_strength = -clf.negative_outlier_factor_

    scores, cal_min, cal_max = normalize_unsupervised_scores(raw_strength)
    cohort_means = {col: float(np.mean(feature_df[col])) for col in feature_names}
    cohort_stds = {col: float(np.std(feature_df[col])) for col in feature_names}

    trained_at = datetime.now(timezone.utc).isoformat()
    model_dir.mkdir(parents=True, exist_ok=True)
    ts_slug = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    artifact_name = f"local_outlier_factor_{model_version}_{ts_slug}_{uuid4().hex[:6]}.joblib"
    hyperparameters = {
        "n_neighbors": n_neighbors,
        "contamination": contamination,
        "novelty": novelty_mode,
        "risk_threshold": risk_threshold,
    }

    joblib.dump(
        {
            "algorithm": "local_outlier_factor",
            "model_name": "Local Outlier Factor (LOF)",
            "is_supervised": False,
            "novelty": novelty_mode,
            "supports_future_inference": novelty_mode,
            "model_version": model_version,
            "training_dataset_id": training_dataset_id,
            "trained_at": trained_at,
            "hyperparameters": hyperparameters,
            "scaler": scaler,
            "model": clf,
            "feature_names": feature_names,
            "cohort_means": cohort_means,
            "cohort_stds": cohort_stds,
            "score_calibration": {"min_raw": cal_min, "max_raw": cal_max},
        },
        model_dir / artifact_name,
    )

    results, suspicious_count = _score_rows_and_explanations(
        feature_df=feature_df,
        feature_names=feature_names,
        consumer_ids=consumer_ids,
        scores=scores,
        preds=preds,
        risk_threshold=risk_threshold,
        cohort_means=cohort_means,
        cohort_stds=cohort_stds,
    )

    flagged_mask = (preds == -1) | (scores >= risk_threshold)
    post_hoc = _build_post_hoc_reference_eval(
        scores=scores,
        flagged_mask=flagged_mask,
        theft_flags=theft_flags,
    )

    evaluation_details: dict[str, Any] = {
        "evaluation_type": "unsupervised_anomaly_detection",
        "is_supervised": False,
        "lof_mode": (
            "novelty=True (reusable detector saved for future unseen cohorts)"
            if novelty_mode
            else "fit_predict (novelty=False, cohort-only)"
        ),
        "note": (
            "Unsupervised Local Outlier Factor — fitted purely on consumption features without theft_flag. "
            "Density outliers can include unusual high-load industrial/commercial profiles."
        ),
        "total_samples": n_samples,
        "n_neighbors_used": n_neighbors,
        "flagged_outliers": suspicious_count,
        "anomaly_rate_pct": round((suspicious_count / max(1, n_samples)) * 100.0, 3),
        "outlier_rate_pct": round((suspicious_count / max(1, n_samples)) * 100.0, 3),
        "mean_anomaly_score": round(float(np.mean(scores)), 5),
        "median_anomaly_score": round(float(np.median(scores)), 5),
        "p90_anomaly_score": round(float(np.percentile(scores, 90)), 5),
        "p95_anomaly_score": round(float(np.percentile(scores, 95)), 5),
        "max_anomaly_score": round(float(np.max(scores)), 5),
    }
    if post_hoc is not None:
        evaluation_details["post_hoc_label_comparison"] = post_hoc

    return {
        "algorithm": "local_outlier_factor",
        "model_name": "Local Outlier Factor (LOF)",
        "is_supervised": False,
        "model_version": model_version,
        "artifact_filename": artifact_name,
        "feature_names": feature_names,
        "hyperparameters": hyperparameters,
        "results": results,
        "suspicious_count": suspicious_count,
        "evaluation_details": evaluation_details,
    }

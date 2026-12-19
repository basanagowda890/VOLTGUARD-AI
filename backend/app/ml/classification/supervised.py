from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
from uuid import uuid4

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

from app.ml.features import build_feature_explanation, score_to_risk_level


def run_supervised_classifier(
    *,
    algorithm: str,
    feature_df: pd.DataFrame,
    theft_flags: list[Optional[int]],
    consumer_ids: list[str],
    parameters: dict[str, Any],
    model_dir: Path,
    training_dataset_id: Optional[str] = None,
    model_version: str = "v1.0",
) -> dict[str, Any]:
    """
    Train & evaluate Random Forest or XGBoost strictly when genuine ground-truth labels
    (both class 0 and class 1) exist in the dataset. Uses stratified split before scaling to
    prevent data leakage and addresses class imbalance.
    """
    if algorithm not in {"random_forest", "xgboost"}:
        raise ValueError(f"Unsupported supervised algorithm '{algorithm}'.")

    labeled_indices = [i for i, lbl in enumerate(theft_flags) if lbl in (0, 1)]
    if len(labeled_indices) < 10:
        raise ValueError(
            "Supervised models require at least 10 labelled consumer records (FLAG in {0, 1}). Use Isolation Forest or LOF for unlabelled datasets."
        )

    y_labeled = np.array([int(theft_flags[i]) for i in labeled_indices], dtype=int)
    unique_classes, class_counts = np.unique(y_labeled, return_counts=True)
    if len(unique_classes) < 2 or int(np.min(class_counts)) < 2:
        raise ValueError(
            "Supervised training requires at least 2 samples in both Normal (0) and Theft-Labelled (1) classes."
        )

    feature_names = list(feature_df.columns)
    X_all = feature_df.to_numpy(dtype=float)
    X_labeled = X_all[labeled_indices]

    test_size = min(0.4, max(0.15, float(parameters.get("test_size", 0.2))))
    n_estimators = int(parameters.get("n_estimators", 150))
    max_depth_raw = parameters.get("max_depth")
    max_depth = int(max_depth_raw) if max_depth_raw not in (None, "", 0) else (12 if algorithm == "random_forest" else 5)
    random_state = int(parameters.get("random_state", 42))
    risk_threshold = float(parameters.get("risk_threshold", 0.50))

    X_train, X_test, y_train, y_test = train_test_split(
        X_labeled,
        y_labeled,
        test_size=test_size,
        random_state=random_state,
        stratify=y_labeled,
    )

    # Fit scaler strictly on training split only to avoid train-test leakage
    scaler = StandardScaler()
    X_train_scaled = scaler.fit_transform(X_train)
    X_test_scaled = scaler.transform(X_test)
    X_all_scaled = scaler.transform(X_all)

    hyperparameters: dict[str, Any] = {
        "n_estimators": n_estimators,
        "max_depth": max_depth,
        "test_size": test_size,
        "random_state": random_state,
        "risk_threshold": risk_threshold,
    }

    if algorithm == "random_forest":
        clf = RandomForestClassifier(
            n_estimators=n_estimators,
            max_depth=max_depth,
            class_weight="balanced",
            random_state=random_state,
            n_jobs=-1,
        )
        model_display = "Random Forest Classifier"
        hyperparameters["class_weight"] = "balanced"
    else:
        pos_cnt = int(np.sum(y_train == 1))
        neg_cnt = int(np.sum(y_train == 0))
        scale_pos = float(neg_cnt / max(1, pos_cnt))
        learning_rate = float(parameters.get("learning_rate", 0.08))
        clf = XGBClassifier(
            n_estimators=n_estimators,
            max_depth=max_depth,
            learning_rate=learning_rate,
            scale_pos_weight=scale_pos,
            random_state=random_state,
            eval_metric="logloss",
            n_jobs=-1,
        )
        model_display = "XGBoost Classifier"
        hyperparameters["learning_rate"] = learning_rate
        hyperparameters["scale_pos_weight"] = round(scale_pos, 4)

    clf.fit(X_train_scaled, y_train)

    # Honest evaluation on held-out stratified test split only
    y_test_prob = clf.predict_proba(X_test_scaled)[:, 1]
    y_test_pred = (y_test_prob >= risk_threshold).astype(int)

    acc = round(float(accuracy_score(y_test, y_test_pred)), 5)
    prec = round(float(precision_score(y_test, y_test_pred, zero_division=0)), 5)
    rec = round(float(recall_score(y_test, y_test_pred, zero_division=0)), 5)
    f1 = round(float(f1_score(y_test, y_test_pred, zero_division=0)), 5)
    roc = round(float(roc_auc_score(y_test, y_test_prob)), 5) if len(np.unique(y_test)) == 2 else None

    tn, fp, fn, tp = confusion_matrix(y_test, y_test_pred, labels=[0, 1]).ravel()
    cm_dict = {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)}

    raw_imp = getattr(clf, "feature_importances_", None)
    importances_map: dict[str, float] = {}
    if raw_imp is not None and len(raw_imp) == len(feature_names):
        importances_map = {
            fname: round(float(val), 5) for fname, val in zip(feature_names, raw_imp)
        }

    all_probs = clf.predict_proba(X_all_scaled)[:, 1]
    cohort_means = {col: float(np.mean(feature_df[col])) for col in feature_names}
    cohort_stds = {col: float(np.std(feature_df[col])) for col in feature_names}

    trained_at = datetime.now(timezone.utc).isoformat()
    model_dir.mkdir(parents=True, exist_ok=True)
    ts_slug = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    artifact_name = f"{algorithm}_{model_version}_{ts_slug}_{uuid4().hex[:6]}.joblib"

    metrics_payload = {
        "accuracy": acc,
        "precision": prec,
        "recall": rec,
        "f1_score": f1,
        "roc_auc": roc,
        "confusion_matrix": cm_dict,
    }

    joblib.dump(
        {
            "algorithm": algorithm,
            "model_name": model_display,
            "is_supervised": True,
            "supports_future_inference": True,
            "model_version": model_version,
            "training_dataset_id": training_dataset_id,
            "trained_at": trained_at,
            "hyperparameters": hyperparameters,
            "scaler": scaler,
            "model": clf,
            "feature_names": feature_names,
            "feature_importances": importances_map,
            "cohort_means": cohort_means,
            "cohort_stds": cohort_stds,
            "evaluation_metrics": metrics_payload,
        },
        model_dir / artifact_name,
    )

    rows_np = feature_df[feature_names].to_numpy(dtype=float)
    results: list[dict[str, Any]] = []
    suspicious_count = 0
    for idx, cid in enumerate(consumer_ids):
        prob = round(float(all_probs[idx]), 5)
        is_flagged = prob >= risk_threshold
        predicted_label = "suspicious_requires_review" if is_flagged else "normal"
        if is_flagged:
            suspicious_count += 1
        risk_level = score_to_risk_level(prob, risk_threshold=risk_threshold)

        row_dict = {col: float(rows_np[idx, c_i]) for c_i, col in enumerate(feature_names)}
        explanation = build_feature_explanation(
            feature_values=row_dict,
            feature_names=feature_names,
            cohort_means=cohort_means,
            cohort_stds=cohort_stds,
            model_importances=importances_map,
            predicted_label=predicted_label,
            risk_level=risk_level,
            score=prob,
        )
        results.append(
            {
                "consumer_number": cid,
                "anomaly_score": prob,
                "risk_level": risk_level,
                "predicted_label": predicted_label,
                "explanation": explanation,
            }
        )

    evaluation_details = {
        "evaluation_type": "supervised_classification",
        "is_supervised": True,
        "train_samples": int(len(X_train)),
        "test_samples": int(len(X_test)),
        "test_split_ratio": test_size,
        "positive_class_test": int(np.sum(y_test == 1)),
        "negative_class_test": int(np.sum(y_test == 0)),
        "feature_importances": importances_map,
    }

    return {
        "algorithm": algorithm,
        "model_name": model_display,
        "is_supervised": True,
        "model_version": model_version,
        "artifact_filename": artifact_name,
        "feature_names": feature_names,
        "hyperparameters": hyperparameters,
        "metrics": metrics_payload,
        "results": results,
        "suspicious_count": suspicious_count,
        "evaluation_details": evaluation_details,
    }

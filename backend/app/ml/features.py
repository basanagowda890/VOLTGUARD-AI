import csv
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import numpy as np
import pandas as pd

from app.ml.preprocessing.sgcc_pipeline import (
    MISSING_TOKENS,
    _iter_csv_chunks,
    _parse_flag_value,
    _parse_numeric_block,
    _resolve_sgcc_columns,
)
from app.schemas.dataset import ColumnMappingConfig

FEATURE_LABELS: dict[str, str] = {
    "average_consumption": "Average Daily Consumption (kWh)",
    "max_consumption": "Peak Consumption (kWh)",
    "min_consumption": "Minimum Consumption (kWh)",
    "std_consumption": "Consumption Standard Deviation",
    "consumption_variation": "Coefficient of Variation",
    "peak_to_avg_ratio": "Peak-to-Average Ratio",
    "zero_reading_ratio": "Zero-Reading Ratio",
    "missing_values_count": "Missing Readings Count",
    "consumption_trend": "Linear Consumption Trend Slope",
    "pct_change_mean": "Mean Stepwise % Change",
    "weekly_std_mean": "Weekly Consumption Volatility",
    "monthly_ratio": "Recent vs Earlier Monthly Ratio",
    "total_consumption": "Total Recorded Consumption (kWh)",
    "consumption_range": "Consumption Spread (Max - Min)",
}


@dataclass(frozen=True)
class ExtractedFeatureMatrix:
    consumer_numbers: list[str]
    theft_flags: list[Optional[int]]
    feature_df: pd.DataFrame
    feature_names: list[str]
    supported_features_note: str


def _safe_float(val: Any, default: float = 0.0) -> float:
    if val is None:
        return default
    try:
        f = float(val)
        return default if (np.isnan(f) or np.isinf(f)) else f
    except (TypeError, ValueError):
        return default


def score_to_risk_level(score: float, risk_threshold: float = 0.65) -> str:
    """Map normalized anomaly/probability score [0, 1] into schema-valid risk tiers."""
    if score >= max(0.85, risk_threshold + 0.15):
        return "critical"
    if score >= risk_threshold:
        return "high"
    if score >= max(0.35, risk_threshold - 0.20):
        return "medium"
    return "low"


def extract_features_from_csv_file(
    file_path: Path,
    *,
    column_mapping: Optional[ColumnMappingConfig] = None,
    missing_strategy: str = "median",
    chunk_rows: int = 5000,
) -> ExtractedFeatureMatrix:
    """
    Extract genuine consumption features per consumer from raw CSV columns.
    Only calculates temporal features (trend, weekly, monthly) when column count supports them.
    """
    meta, chunk_iter = _iter_csv_chunks(file_path, chunk_rows=chunk_rows)
    cons_col, flag_col, consumption_cols, _fmt, format_errors = _resolve_sgcc_columns(
        meta.headers, column_mapping=column_mapping
    )
    if format_errors or cons_col is None or not consumption_cols:
        raise ValueError("; ".join(format_errors) if format_errors else "Invalid CSV columns for feature extraction.")

    n_days = len(consumption_cols)
    use_trend = n_days >= 2
    use_weekly = n_days >= 7
    use_monthly = n_days >= 30

    seen_consumers: set[str] = set()
    consumer_numbers: list[str] = []
    theft_flags: list[Optional[int]] = []
    chunk_frames: list[pd.DataFrame] = []

    x_centered: Optional[np.ndarray] = None
    x_denom = 1.0
    if use_trend:
        x = np.arange(n_days, dtype=float)
        x_centered = x - np.mean(x)
        x_denom = float(max(1e-9, np.dot(x_centered, x_centered)))

    for _start_line, df in chunk_iter:
        cons_list = df[cons_col].fillna("").astype(str).str.strip().tolist()
        keep_indices: list[int] = []
        chunk_cids: list[str] = []
        for idx, cid in enumerate(cons_list):
            if cid.lower() in MISSING_TOKENS or cid in seen_consumers:
                continue
            seen_consumers.add(cid)
            keep_indices.append(idx)
            chunk_cids.append(cid)
        if not keep_indices:
            continue

        df = df.iloc[keep_indices].reset_index(drop=True)
        chunk_flags: list[Optional[int]] = []
        if flag_col and flag_col in df.columns:
            for raw_f in df[flag_col].tolist():
                kind, flag_val = _parse_flag_value(raw_f)
                chunk_flags.append(flag_val if kind == "valid" else None)
        else:
            chunk_flags = [None] * len(df)

        n_rows = len(df)
        matrix, miss_mat, _inv_mat, _inf_mat, _neg_mat = _parse_numeric_block(df, consumption_cols)
        missing_counts = np.sum(miss_mat, axis=1).astype(float)

        # Vectorized per-row imputation inside ML feature matrix (never alters stored raw CSV)
        nan_mask = np.isnan(matrix)
        has_obs = ~np.all(nan_mask, axis=1)
        global_med = float(np.median(matrix[~nan_mask])) if np.any(~nan_mask) else 0.0
        default_fill = 0.0 if missing_strategy == "zero" else global_med

        row_fills = np.full(n_rows, default_fill, dtype=float)
        if missing_strategy == "zero":
            row_fills[:] = 0.0
        elif missing_strategy == "mean" and np.any(has_obs):
            row_fills[has_obs] = np.nanmean(matrix[has_obs], axis=1)
        elif np.any(has_obs):
            row_fills[has_obs] = np.nanmedian(matrix[has_obs], axis=1)

        filled = np.where(nan_mask, row_fills[:, None], matrix)

        avg_vals = np.mean(filled, axis=1)
        max_vals = np.max(filled, axis=1)
        min_vals = np.min(filled, axis=1)
        std_vals = np.std(filled, axis=1)
        denoms = np.where(np.abs(avg_vals) > 1e-6, np.abs(avg_vals), 1e-6)
        cv_vals = std_vals / denoms
        peak_ratios = np.where(np.abs(avg_vals) > 1e-6, max_vals / denoms, 0.0)
        zero_ratios = np.mean(np.abs(filled) <= 1e-6, axis=1)

        chunk_data: dict[str, np.ndarray] = {
            "average_consumption": np.round(avg_vals, 6),
            "max_consumption": np.round(max_vals, 6),
            "min_consumption": np.round(min_vals, 6),
            "std_consumption": np.round(std_vals, 6),
            "consumption_variation": np.round(cv_vals, 6),
            "peak_to_avg_ratio": np.round(peak_ratios, 6),
            "zero_reading_ratio": np.round(zero_ratios, 6),
            "missing_values_count": missing_counts,
        }

        if use_trend and x_centered is not None:
            slopes = ((filled - avg_vals[:, None]) @ x_centered) / x_denom
            prev_vals = filled[:, :-1]
            next_vals = filled[:, 1:]
            safe_prev = np.where(np.abs(prev_vals) > 1e-6, np.abs(prev_vals), 1.0)
            pct_chg = np.mean(np.abs(next_vals - prev_vals) / safe_prev, axis=1)
            chunk_data["consumption_trend"] = np.round(slopes, 6)
            chunk_data["pct_change_mean"] = np.round(pct_chg, 6)

        if use_weekly:
            n_weeks = n_days // 7
            weekly_slice = filled[:, : n_weeks * 7].reshape(n_rows, n_weeks, 7)
            weekly_means = np.mean(weekly_slice, axis=2)
            chunk_data["weekly_std_mean"] = np.round(np.std(weekly_means, axis=1), 6)

        if use_monthly:
            half = n_days // 2
            earlier_avg = np.mean(filled[:, :half], axis=1)
            recent_avg = np.mean(filled[:, half:], axis=1)
            safe_early = np.where(np.abs(earlier_avg) > 1e-6, earlier_avg, 1.0)
            chunk_data["monthly_ratio"] = np.round(recent_avg / safe_early, 6)

        consumer_numbers.extend(chunk_cids)
        theft_flags.extend(chunk_flags)
        chunk_frames.append(pd.DataFrame(chunk_data))

    if not chunk_frames:
        raise ValueError("No valid consumer rows found to extract ML features.")

    feature_df = pd.concat(chunk_frames, ignore_index=True)
    if not np.all(np.isfinite(feature_df.to_numpy(dtype=float))):
        raise ValueError("Feature matrix validation failed: non-finite NaN or Inf values detected.")

    feature_names = list(feature_df.columns)
    note = (
        f"Extracted {len(feature_names)} consumption features from {n_days} historical columns "
        f"(trend={'yes' if use_trend else 'no'}, weekly={'yes' if use_weekly else 'no'}, monthly={'yes' if use_monthly else 'no'})."
    )
    return ExtractedFeatureMatrix(
        consumer_numbers=consumer_numbers,
        theft_flags=theft_flags,
        feature_df=feature_df,
        feature_names=feature_names,
        supported_features_note=note,
    )


def extract_features_from_consumer_records(
    records: list[dict[str, Any]],
) -> ExtractedFeatureMatrix:
    """Fallback feature extractor using processed PostgreSQL consumer aggregates."""
    if not records:
        raise ValueError("Dataset has no processed consumer records.")

    consumer_numbers: list[str] = []
    theft_flags: list[Optional[int]] = []
    rows: list[dict[str, float]] = []

    for rec in records:
        avg_v = _safe_float(rec.get("average_consumption"), 0.0)
        max_v = _safe_float(rec.get("maximum_consumption"), avg_v)
        min_v = _safe_float(rec.get("minimum_consumption"), avg_v)
        tot_v = _safe_float(rec.get("total_consumption"), 0.0)
        miss_v = float(rec.get("missing_values_count") or 0)
        denom = abs(avg_v) if abs(avg_v) > 1e-6 else 1.0

        consumer_numbers.append(str(rec["consumer_number"]))
        tf = rec.get("theft_flag")
        theft_flags.append(int(tf) if tf in (0, 1) else None)
        rows.append(
            {
                "average_consumption": avg_v,
                "max_consumption": max_v,
                "min_consumption": min_v,
                "total_consumption": tot_v,
                "consumption_range": max_v - min_v,
                "peak_to_avg_ratio": round(max_v / denom, 6),
                "missing_values_count": miss_v,
            }
        )

    feature_df = pd.DataFrame(rows)
    return ExtractedFeatureMatrix(
        consumer_numbers=consumer_numbers,
        theft_flags=theft_flags,
        feature_df=feature_df,
        feature_names=list(feature_df.columns),
        supported_features_note="Extracted 7 aggregate features from stored PostgreSQL consumer records.",
    )


def extract_consumer_series_from_csv(
    file_path: Path,
    consumer_number: str,
    *,
    column_mapping: Optional[ColumnMappingConfig] = None,
    chunk_rows: int = 5000,
) -> dict[str, Any]:
    """Read genuine historical daily/weekly/monthly consumption series for one consumer."""
    _ = chunk_rows  # Kept for signature compatibility; fast single-pass csv.reader needs no chunk DF allocation.
    target_cid = consumer_number.strip()
    target_row: Optional[list[str]] = None
    headers: list[str] = []
    cons_col: Optional[str] = None
    consumption_cols: list[str] = []

    for enc in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            with file_path.open("r", encoding=enc, newline="") as fh:
                reader = csv.reader(fh)
                headers = [str(h).strip() for h in next(reader, [])]
                if not headers:
                    return {"daily": [], "weekly": [], "monthly": [], "total_points": 0}
                cons_col, _flag_col, consumption_cols, _fmt, format_errors = _resolve_sgcc_columns(
                    headers, column_mapping=column_mapping
                )
                if format_errors or cons_col is None:
                    return {"daily": [], "weekly": [], "monthly": [], "total_points": 0}
                cons_idx = headers.index(cons_col)
                for row in reader:
                    if cons_idx < len(row) and row[cons_idx].strip() == target_cid:
                        target_row = row
                        break
            break
        except UnicodeDecodeError:
            continue

    if target_row is None:
        return {"daily": [], "weekly": [], "monthly": [], "total_points": 0}

    col_index_map = {col: idx for idx, col in enumerate(headers)}
    daily_points: list[dict[str, Any]] = []
    valid_values: list[float] = []
    row_len = len(target_row)
    for col in consumption_cols:
        c_idx = col_index_map.get(col)
        raw_val = target_row[c_idx].strip() if (c_idx is not None and c_idx < row_len) else ""
        if raw_val.lower() in MISSING_TOKENS:
            kwh_val: Optional[float] = None
        else:
            try:
                num = float(raw_val)
                kwh_val = None if (np.isnan(num) or np.isinf(num)) else round(num, 4)
            except ValueError:
                kwh_val = None
        if kwh_val is not None:
            valid_values.append(kwh_val)
        daily_points.append({"period": col, "kwh": kwh_val})

    baseline = round(float(np.mean(valid_values)), 4) if valid_values else 0.0
    for pt in daily_points:
        pt["baseline_kwh"] = baseline

    weekly_points: list[dict[str, Any]] = []
    if len(daily_points) >= 7:
        for w_idx in range(0, len(daily_points) // 7):
            slice_pts = [p["kwh"] for p in daily_points[w_idx * 7 : (w_idx + 1) * 7] if p["kwh"] is not None]
            if slice_pts:
                weekly_points.append(
                    {
                        "period": f"Week {w_idx + 1}",
                        "avg_kwh": round(float(np.mean(slice_pts)), 4),
                        "total_kwh": round(float(np.sum(slice_pts)), 4),
                    }
                )

    monthly_points: list[dict[str, Any]] = []
    if len(daily_points) >= 30:
        for m_idx in range(0, len(daily_points) // 30):
            slice_pts = [p["kwh"] for p in daily_points[m_idx * 30 : (m_idx + 1) * 30] if p["kwh"] is not None]
            if slice_pts:
                monthly_points.append(
                    {
                        "period": f"Month {m_idx + 1}",
                        "avg_kwh": round(float(np.mean(slice_pts)), 4),
                        "total_kwh": round(float(np.sum(slice_pts)), 4),
                    }
                )

    return {
        "daily": daily_points,
        "weekly": weekly_points,
        "monthly": monthly_points,
        "total_points": len(daily_points),
        "observed_points": len(valid_values),
        "baseline_avg_kwh": baseline,
    }


def build_feature_explanation(
    *,
    feature_values: dict[str, float],
    feature_names: list[str],
    cohort_means: dict[str, float],
    cohort_stds: dict[str, float],
    model_importances: Optional[dict[str, float]] = None,
    predicted_label: str,
    risk_level: str,
    score: float,
) -> dict[str, Any]:
    """Build transparent feature attribution and advisory narrative for a detection result."""
    contributions: list[dict[str, Any]] = []
    for fname in feature_names:
        val = float(feature_values.get(fname, 0.0))
        mean = float(cohort_means.get(fname, 0.0))
        std = float(cohort_stds.get(fname, 1.0))
        safe_std = std if std > 1e-6 else 1.0
        z_score = (val - mean) / safe_std
        weight = float(model_importances.get(fname, 1.0 / max(1, len(feature_names)))) if model_importances else abs(z_score)
        importance = abs(z_score) * (0.5 + weight) if model_importances else abs(z_score)

        direction = "Increases Suspicion" if abs(z_score) >= 1.0 else "Within Normal Band"
        if val > mean + safe_std:
            detail = f"Observed {val:.2f} is significantly above the dataset average ({mean:.2f})."
        elif val < mean - safe_std:
            detail = f"Observed {val:.2f} is noticeably below the dataset average ({mean:.2f})."
        else:
            detail = f"Observed {val:.2f} aligns closely with the dataset average ({mean:.2f})."

        contributions.append(
            {
                "feature": fname,
                "label": FEATURE_LABELS.get(fname, fname.replace("_", " ").title()),
                "observed_value": round(val, 4),
                "cohort_mean": round(mean, 4),
                "z_score": round(z_score, 4),
                "importance": round(float(importance), 4),
                "direction": direction,
                "explanation": detail,
            }
        )

    contributions.sort(key=lambda c: c["importance"], reverse=True)
    top_factors = contributions[:6]

    reasons: list[str] = []
    for item in top_factors[:3]:
        if abs(item["z_score"]) >= 1.2:
            if item["feature"] == "average_consumption" and item["z_score"] > 0:
                reasons.append("Consumption is significantly higher than the cohort historical average.")
            elif item["feature"] == "average_consumption" and item["z_score"] < 0:
                reasons.append("Consumption is unusually low compared to historical baseline peers.")
            elif item["feature"] in {"std_consumption", "consumption_variation", "pct_change_mean"}:
                reasons.append("Unusual consumption variation was detected across readings.")
            elif item["feature"] == "zero_reading_ratio" and item["z_score"] > 0:
                reasons.append("Elevated proportion of near-zero consumption readings detected.")
            else:
                reasons.append(item["explanation"])

    if not reasons:
        if predicted_label == "suspicious_requires_review":
            reasons.append("Combined consumption pattern differs from the model's learned normal patterns.")
        else:
            reasons.append("Consumption profile aligns within normal learned cohort bounds.")

    summary_text = (
        f"Risk tier '{risk_level}' (score {score:.4f}): {' '.join(reasons)} "
        "Note: Anomaly scores indicate suspicious activity requiring human verification, not proof of electricity theft."
    )

    return {
        "summary": summary_text,
        "reasons": reasons,
        "top_features": top_factors,
    }

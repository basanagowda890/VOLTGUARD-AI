from collections import Counter
import csv
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import tempfile
from typing import Any, Iterator, Optional

import numpy as np
import pandas as pd

from app.schemas.dataset import ColumnMappingConfig, PreprocessingConfigRequest

MISSING_TOKENS = {"", "na", "n/a", "nan", "null", "none", "nil"}
CONSUMER_ID_ALIASES = {"cons_no", "consumer_no", "consumer_id", "consumer_number"}
FLAG_ALIASES = {"flag", "theft_flag", "label", "is_theft"}
MAX_TRACKED_UNIQUES_PER_COL = 10_000


class CsvFormatError(ValueError):
    """Raised when uploaded CSV files are empty, binary, or structurally malformed."""


@dataclass(frozen=True)
class AnalysisBundle:
    is_valid_sgcc: bool
    validation_summary: dict[str, Any]
    quality_report: dict[str, Any]
    columns_metadata: list[dict[str, Any]]
    cons_col: Optional[str]
    flag_col: Optional[str]
    consumption_cols: list[str]


@dataclass(frozen=True)
class PreprocessedDatasetResult:
    consumer_rows: list[dict[str, Any]]
    rejected_records: list[dict[str, Any]]
    preprocessing_summary: dict[str, Any]


def _detect_file_encoding(file_path: Path) -> str:
    """Validate non-empty text CSV and determine readable encoding without loading the full file."""
    if not file_path.exists():
        raise CsvFormatError("CSV file not found for processing.")

    size = file_path.stat().st_size
    if size == 0:
        raise CsvFormatError("Uploaded CSV file is empty.")

    with file_path.open("rb") as fb:
        head = fb.read(65536)
        if not head.strip():
            # Check remaining bytes only if first 64KB was purely whitespace
            has_content = False
            while True:
                blk = fb.read(65536)
                if not blk:
                    break
                if blk.strip():
                    has_content = True
                    break
            if not has_content:
                raise CsvFormatError("Uploaded CSV file is empty.")

        if b"\x00" in head:
            raise CsvFormatError("File contains binary NUL bytes and is not a valid text CSV.")

    for encoding in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            with file_path.open("r", encoding=encoding, newline="") as ft:
                # Probe up to first 4 MB to detect encoding cleanly without scanning 500 MB twice
                ft.read(4 * 1024 * 1024)
            return encoding
        except UnicodeDecodeError:
            continue

    raise CsvFormatError("Unable to decode CSV file using UTF-8 or Latin-1 encoding.")


def _resolve_sgcc_columns(
    headers: list[str],
    column_mapping: Optional[ColumnMappingConfig] = None,
) -> tuple[Optional[str], Optional[str], list[str], str, list[str]]:
    """
    Identify CONS_NO, FLAG, and daily consumption columns cleanly.
    Never silently guesses ambiguous columns.
    """
    errors: list[str] = []
    header_set = set(headers)

    cons_col: Optional[str] = None
    mapping_used = False
    if column_mapping and column_mapping.consumer_id_column:
        mapping_used = True
        if column_mapping.consumer_id_column in header_set:
            cons_col = column_mapping.consumer_id_column
        else:
            errors.append(
                f"Mapped consumer ID column '{column_mapping.consumer_id_column}' does not exist in CSV."
            )
    elif "CONS_NO" in header_set:
        cons_col = "CONS_NO"
    else:
        alias_matches = [h for h in headers if h.lower() in CONSUMER_ID_ALIASES]
        if len(alias_matches) == 1:
            cons_col = alias_matches[0]
            mapping_used = True
        elif len(alias_matches) > 1:
            errors.append(
                f"Ambiguous consumer ID columns detected ({', '.join(alias_matches)}). Provide explicit column_mapping."
            )
        else:
            errors.append("Missing required SGCC consumer identifier column 'CONS_NO'.")

    flag_col: Optional[str] = None
    if column_mapping and column_mapping.flag_column:
        mapping_used = True
        if column_mapping.flag_column in header_set:
            flag_col = column_mapping.flag_column
        else:
            errors.append(
                f"Mapped label column '{column_mapping.flag_column}' does not exist in CSV."
            )
    elif "FLAG" in header_set:
        flag_col = "FLAG"
    else:
        flag_matches = [h for h in headers if h.lower() in FLAG_ALIASES and h != cons_col]
        if len(flag_matches) == 1:
            flag_col = flag_matches[0]
            mapping_used = True
        elif len(flag_matches) > 1:
            errors.append(
                f"Ambiguous label columns detected ({', '.join(flag_matches)}). Provide explicit column_mapping."
            )
        else:
            errors.append("Missing required SGCC label column 'FLAG'.")

    if cons_col and flag_col and cons_col == flag_col:
        errors.append("Consumer ID column and FLAG column cannot reference the same column.")

    excluded = {c for c in (cons_col, flag_col) if c is not None}
    consumption_cols = [h for h in headers if h not in excluded]

    if not consumption_cols:
        errors.append("No daily electricity consumption columns found after CONS_NO and FLAG.")

    if errors:
        detected_format = "non_sgcc_or_invalid"
    elif cons_col == "CONS_NO" and flag_col == "FLAG" and not mapping_used:
        detected_format = "sgcc_standard"
    else:
        detected_format = "sgcc_mapped"

    return cons_col, flag_col, consumption_cols, detected_format, errors


def _parse_flag_value(raw_val: Any) -> tuple[str, Optional[int]]:
    if raw_val is None:
        return ("missing", None)
    text = str(raw_val).strip()
    if text.lower() in MISSING_TOKENS:
        return ("missing", None)
    if text in {"0", "0.0"}:
        return ("valid", 0)
    if text in {"1", "1.0"}:
        return ("valid", 1)
    try:
        parsed = float(text)
        if parsed == 0.0:
            return ("valid", 0)
        if parsed == 1.0:
            return ("valid", 1)
    except ValueError:
        pass
    return ("invalid", None)


@dataclass
class _CsvStreamMeta:
    headers: list[str]
    unique_headers: list[str]
    duplicate_headers: list[str]
    malformed_rows_count: int = 0
    malformed_row_samples: list[int] | None = None
    total_valid_rows: int = 0


def _iter_csv_chunks(
    file_path: Path,
    chunk_rows: int = 5000,
) -> tuple[_CsvStreamMeta, Iterator[tuple[int, pd.DataFrame]]]:
    """
    Read header metadata first, then return a generator yielding cell-bounded DataFrame chunks
    along with starting 1-based line numbers so large CSVs (up to 500 MB) never load fully into RAM.
    """
    encoding = _detect_file_encoding(file_path)

    with file_path.open("r", encoding=encoding, newline="") as fh:
        reader = csv.reader(fh)
        raw_headers: Optional[list[str]] = None
        for row in reader:
            if any(cell.strip() != "" for cell in row):
                raw_headers = [h.strip() for h in row]
                break

        if raw_headers is None:
            raise CsvFormatError("Uploaded CSV contains no header or data rows.")
        if any(h == "" for h in raw_headers):
            raise CsvFormatError("CSV header contains empty column names.")
        if len(raw_headers) < 2:
            raise CsvFormatError(
                "CSV must contain at least 2 columns (consumer ID and consumption/label)."
            )

    header_counts = Counter(raw_headers)
    duplicate_headers = sorted([h for h, cnt in header_counts.items() if cnt > 1])

    unique_headers: list[str] = []
    seen: dict[str, int] = {}
    for col in raw_headers:
        count = seen.get(col, 0)
        seen[col] = count + 1
        unique_headers.append(col if count == 0 else f"{col}__dup_{count}")

    meta = _CsvStreamMeta(
        headers=raw_headers,
        unique_headers=unique_headers,
        duplicate_headers=duplicate_headers,
        malformed_rows_count=0,
        malformed_row_samples=[],
        total_valid_rows=0,
    )

    # Cap memory per chunk at ~2,000,000 cells so wide SGCC files parse in ~22 chunks instead of ~88
    effective_chunk = max(500, min(chunk_rows, 2_000_000 // max(1, len(raw_headers))))

    def _chunk_generator() -> Iterator[tuple[int, pd.DataFrame]]:
        with file_path.open("r", encoding=encoding, newline="") as fh:
            reader = csv.reader(fh)
            header_consumed = False
            buffer: list[list[str]] = []
            buffer_start_line = 2
            line_num = 0
            expected_width = len(raw_headers)

            try:
                for row in reader:
                    line_num += 1
                    if not any(row):
                        continue
                    if not header_consumed:
                        header_consumed = True
                        continue

                    if len(row) != expected_width:
                        meta.malformed_rows_count += 1
                        if meta.malformed_row_samples is not None and len(meta.malformed_row_samples) < 20:
                            meta.malformed_row_samples.append(line_num)
                        continue

                    if not buffer:
                        buffer_start_line = line_num
                    buffer.append(row)
                    meta.total_valid_rows += 1

                    if len(buffer) >= effective_chunk:
                        yield buffer_start_line, pd.DataFrame(buffer, columns=unique_headers, dtype=object)
                        buffer = []
            except csv.Error as exc:
                raise CsvFormatError(f"Malformed CSV syntax near line {line_num}: {exc}") from exc
            except UnicodeDecodeError as exc:
                raise CsvFormatError(f"Encoding error while reading CSV near line {line_num}: {exc}") from exc

            if buffer:
                yield buffer_start_line, pd.DataFrame(buffer, columns=unique_headers, dtype=object)

    return meta, _chunk_generator()


@dataclass(frozen=True)
class HeaderPreflightBundle:
    is_valid_sgcc: bool
    validation_summary: dict[str, Any]
    quality_report: dict[str, Any]
    columns_metadata: list[dict[str, Any]]
    cons_col: Optional[str]
    flag_col: Optional[str]
    consumption_cols: list[str]


def inspect_csv_header_fast(
    file_path: Path,
    column_mapping: Optional[ColumnMappingConfig] = None,
) -> HeaderPreflightBundle:
    """
    Fast O(1) header + first-row structural validation for uploads (never scans 500 MB synchronously).
    Full cell-by-cell validation & quality metrics execute asynchronously/separately via /validate.
    """
    if not file_path.exists():
        raise CsvFormatError("CSV file not found for validation.")

    size = file_path.stat().st_size
    if size == 0:
        raise CsvFormatError("Uploaded CSV file is empty.")

    with file_path.open("rb") as fb:
        head = fb.read(65536)
        if not head.strip():
            raise CsvFormatError("Uploaded CSV file is empty.")
        if b"\x00" in head:
            raise CsvFormatError("File contains binary NUL bytes and is not a valid text CSV.")

    encoding = "latin-1"
    for candidate in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            head.decode(candidate, errors="strict")
            encoding = candidate
            break
        except UnicodeDecodeError:
            # Handle partial multi-byte UTF-8 sequence at exact 64KB slice boundary safely
            try:
                head[:-4].decode(candidate, errors="strict")
                encoding = candidate
                break
            except UnicodeDecodeError:
                continue

    raw_headers: Optional[list[str]] = None
    first_data_row: Optional[list[str]] = None
    try:
        with file_path.open("r", encoding=encoding, newline="") as fh:
            reader = csv.reader(fh)
            for row in reader:
                if not any(cell.strip() != "" for cell in row):
                    continue
                if raw_headers is None:
                    raw_headers = [h.strip() for h in row]
                else:
                    first_data_row = row
                    break
    except csv.Error as exc:
        raise CsvFormatError(f"Malformed CSV syntax: {exc}") from exc
    except UnicodeDecodeError as exc:
        raise CsvFormatError(f"Unable to decode CSV header using {encoding}: {exc}") from exc

    if raw_headers is None or first_data_row is None:
        raise CsvFormatError("CSV must contain a header row and at least one consumer record.")
    if any(h == "" for h in raw_headers):
        raise CsvFormatError("CSV header contains empty column names.")
    if len(raw_headers) < 2:
        raise CsvFormatError(
            "CSV must contain at least 2 columns (consumer ID and consumption/label)."
        )
    if len(first_data_row) != len(raw_headers):
        raise CsvFormatError(
            f"Malformed CSV row: first record has {len(first_data_row)} column(s), expected {len(raw_headers)}."
        )

    header_counts = Counter(raw_headers)
    duplicate_headers = sorted([h for h, cnt in header_counts.items() if cnt > 1])

    cons_col, flag_col, consumption_cols, detected_format, format_errors = _resolve_sgcc_columns(
        raw_headers, column_mapping=column_mapping
    )
    errors = list(format_errors)
    if duplicate_headers:
        errors.append(f"Duplicate column names detected: {', '.join(duplicate_headers)}")

    columns_metadata: list[dict[str, Any]] = []
    for col_name in raw_headers:
        if col_name == cons_col:
            columns_metadata.append(
                {
                    "column_name": col_name,
                    "data_type": "string",
                    "is_required": True,
                    "missing_count": 0,
                    "metadata": {"role": "consumer_id", "quality_status": "Healthy"},
                }
            )
        elif col_name == flag_col:
            columns_metadata.append(
                {
                    "column_name": col_name,
                    "data_type": "smallint",
                    "is_required": True,
                    "missing_count": 0,
                    "metadata": {"role": "label", "quality_status": "Healthy"},
                }
            )
        else:
            columns_metadata.append(
                {
                    "column_name": col_name,
                    "data_type": "numeric",
                    "is_required": False,
                    "missing_count": 0,
                    "metadata": {"role": "consumption", "quality_status": "Healthy"},
                }
            )

    is_valid_sgcc = (
        detected_format in {"sgcc_standard", "sgcc_mapped"} and len(duplicate_headers) == 0
    )

    # Fast O(bytes) newline scan so UI displays real record count immediately after upload instead of 0
    newline_count = 0
    ends_with_nl = True
    with file_path.open("rb") as fb_cnt:
        while True:
            blk = fb_cnt.read(4 * 1024 * 1024)
            if not blk:
                break
            newline_count += blk.count(b"\n")
            ends_with_nl = blk.endswith(b"\n")
    if not ends_with_nl:
        newline_count += 1
    estimated_records = max(1, newline_count - 1)

    validation_summary = {
        "validation_scope": "header_preflight",
        "is_full_validation_complete": False,
        "detected_format": detected_format,
        "is_valid_sgcc": is_valid_sgcc,
        "identified_columns": {
            "consumer_id": cons_col,
            "flag": flag_col,
            "consumption_columns_count": len(consumption_cols),
            "sample_consumption_columns": consumption_cols[:10],
        },
        "duplicate_column_names": duplicate_headers,
        "errors": errors,
        "warnings": ["Full row-by-row SGCC validation pending — cell quality metrics update after validation completes."],
        "validated_at": datetime.now(timezone.utc).isoformat(),
    }

    quality_report = {
        "total_records": estimated_records,
        "total_consumers": estimated_records,
        "total_columns": len(raw_headers),
        "consumption_columns_count": len(consumption_cols),
        "is_full_quality_complete": False,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }

    return HeaderPreflightBundle(
        is_valid_sgcc=is_valid_sgcc,
        validation_summary=validation_summary,
        quality_report=quality_report,
        columns_metadata=columns_metadata,
        cons_col=cons_col,
        flag_col=flag_col,
        consumption_cols=consumption_cols,
    )


def _parse_numeric_block(
    df: pd.DataFrame,
    df_cols: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    Vectorized numeric parsing of a 2D consumption block without altering missing tokens into zero.
    Returns (float_matrix, is_missing_bool, is_invalid_bool, is_inf_bool, is_neg_bool).
    """
    n_rows = len(df)
    n_cols = len(df_cols)
    if n_rows == 0 or n_cols == 0:
        empty_f = np.empty((n_rows, n_cols), dtype=float)
        empty_b = np.empty((n_rows, n_cols), dtype=bool)
        return empty_f, empty_b, empty_b, empty_b, empty_b

    raw_obj = df[df_cols].to_numpy(dtype=object)
    flat_str = pd.Series(raw_obj.ravel(), dtype=object).fillna("").astype(str).str.strip()
    is_missing_flat = flat_str.str.lower().isin(MISSING_TOKENS).to_numpy(dtype=bool)

    float_flat = np.full(n_rows * n_cols, np.nan, dtype=float)
    non_miss_vals = flat_str[~is_missing_flat]
    if len(non_miss_vals) > 0:
        parsed = pd.to_numeric(non_miss_vals, errors="coerce").to_numpy(dtype=float, na_value=np.nan)
        float_flat[~is_missing_flat] = parsed

    is_inf_flat = np.isinf(float_flat)
    is_invalid_flat = (~is_missing_flat) & (np.isnan(float_flat) | is_inf_flat)
    clean_flat = np.where(is_invalid_flat, np.nan, float_flat)
    is_neg_flat = (~np.isnan(clean_flat)) & (clean_flat < 0)

    return (
        clean_flat.reshape(n_rows, n_cols),
        is_missing_flat.reshape(n_rows, n_cols),
        is_invalid_flat.reshape(n_rows, n_cols),
        is_inf_flat.reshape(n_rows, n_cols),
        is_neg_flat.reshape(n_rows, n_cols),
    )


def analyze_csv_file(
    file_path: Path,
    column_mapping: Optional[ColumnMappingConfig] = None,
    chunk_rows: int = 5000,
) -> AnalysisBundle:
    """
    Validate SGCC structure and compute comprehensive data quality metrics chunk-by-chunk
    using Pandas & NumPy WITHOUT altering missing values or loading large files fully into RAM.
    """
    meta, chunk_iter = _iter_csv_chunks(file_path, chunk_rows=chunk_rows)
    cons_col, flag_col, consumption_cols, detected_format, format_errors = _resolve_sgcc_columns(
        meta.headers, column_mapping=column_mapping
    )

    errors = list(format_errors)
    warnings: list[str] = []
    if meta.duplicate_headers:
        errors.append(f"Duplicate column names detected: {', '.join(meta.duplicate_headers)}")

    seen_consumers: set[str] = set()
    duplicate_consumer_ids = 0
    duplicate_consumer_samples: list[str] = []
    empty_consumer_ids = 0

    seen_row_digests: set[bytes] = set()
    duplicate_rows = 0

    normal_consumers_count = 0
    theft_consumers_count = 0
    invalid_labels_count = 0
    missing_flag_count = 0
    invalid_flag_samples: list[str] = []

    num_cols = len(meta.unique_headers)
    col_missing_counts = [0] * num_cols
    col_invalid_counts = [0] * num_cols
    col_inf_counts = [0] * num_cols
    col_neg_counts = [0] * num_cols
    col_uniques: list[set[str]] = [set() for _ in range(num_cols)]

    has_any_chunk = False
    seen_row_hashes: set[int] = set()
    header_to_indices: dict[str, list[int]] = {}
    for idx, u_col in enumerate(meta.unique_headers):
        header_to_indices.setdefault(u_col, []).append(idx)

    cons_u_col = cons_col if cons_col in header_to_indices else None
    flag_u_col = flag_col if flag_col in header_to_indices else None
    numeric_indices = [
        idx
        for idx, orig in enumerate(meta.headers)
        if orig != cons_col and orig != flag_col
    ]
    numeric_u_cols = [meta.unique_headers[idx] for idx in numeric_indices]

    for _start_line, df in chunk_iter:
        has_any_chunk = True

        # Vectorized C-speed row hashing for duplicate row detection
        row_hashes = pd.util.hash_pandas_object(df, index=False).to_numpy()
        for hv in row_hashes.tolist():
            if hv in seen_row_hashes:
                duplicate_rows += 1
            else:
                seen_row_hashes.add(hv)

        # Consumer ID checks
        if cons_u_col:
            cons_idx = header_to_indices[cons_u_col][0]
            cons_series = df[cons_u_col].fillna("").astype(str).str.strip()
            for cid in cons_series.tolist():
                if cid.lower() in MISSING_TOKENS:
                    empty_consumer_ids += 1
                elif cid in seen_consumers:
                    duplicate_consumer_ids += 1
                    if len(duplicate_consumer_samples) < 10 and cid not in duplicate_consumer_samples:
                        duplicate_consumer_samples.append(cid)
                else:
                    seen_consumers.add(cid)
            if len(col_uniques[cons_idx]) < MAX_TRACKED_UNIQUES_PER_COL:
                non_empty_cids = cons_series[~cons_series.str.lower().isin(MISSING_TOKENS)].unique().tolist()
                col_uniques[cons_idx].update(non_empty_cids[: MAX_TRACKED_UNIQUES_PER_COL - len(col_uniques[cons_idx])])

        # FLAG checks
        if flag_u_col:
            flag_idx = header_to_indices[flag_u_col][0]
            flag_series = df[flag_u_col].fillna("").astype(str).str.strip()
            for raw_flag in flag_series.tolist():
                kind, flag_int = _parse_flag_value(raw_flag)
                if kind == "valid":
                    if flag_int == 0:
                        normal_consumers_count += 1
                    else:
                        theft_consumers_count += 1
                elif kind == "missing":
                    missing_flag_count += 1
                else:
                    invalid_labels_count += 1
                    if len(invalid_flag_samples) < 10:
                        invalid_flag_samples.append(str(raw_flag))
            if len(col_uniques[flag_idx]) < MAX_TRACKED_UNIQUES_PER_COL:
                non_empty_f = flag_series[~flag_series.str.lower().isin(MISSING_TOKENS)].unique().tolist()
                col_uniques[flag_idx].update(non_empty_f[: MAX_TRACKED_UNIQUES_PER_COL - len(col_uniques[flag_idx])])

        # Vectorized per-column statistics across all numeric columns in one pass
        if numeric_u_cols:
            clean_mat, miss_mat, inv_mat, inf_mat, neg_mat = _parse_numeric_block(df, numeric_u_cols)
            miss_sums = np.sum(miss_mat, axis=0)
            inv_sums = np.sum(inv_mat, axis=0)
            inf_sums = np.sum(inf_mat, axis=0)
            neg_sums = np.sum(neg_mat, axis=0)

            for pos, col_idx in enumerate(numeric_indices):
                col_missing_counts[col_idx] += int(miss_sums[pos])
                col_invalid_counts[col_idx] += int(inv_sums[pos])
                col_inf_counts[col_idx] += int(inf_sums[pos])
                col_neg_counts[col_idx] += int(neg_sums[pos])
                if len(col_uniques[col_idx]) < 200 and num_cols <= 60:
                    col_vals = clean_mat[:, pos]
                    finite = col_vals[~np.isnan(col_vals)]
                    if len(finite) > 0:
                        col_uniques[col_idx].update(
                            [str(v) for v in np.unique(finite)[: 200 - len(col_uniques[col_idx])]]
                        )

    if not has_any_chunk:
        if meta.malformed_rows_count > 0:
            raise CsvFormatError(
                f"All {meta.malformed_rows_count} data row(s) are malformed (column count mismatch against header width {len(meta.headers)})."
            )
        raise CsvFormatError("CSV must contain a header row and at least one consumer record.")

    total_rows = meta.total_valid_rows
    total_columns = len(meta.headers)
    distinct_consumers = len(seen_consumers)

    if meta.malformed_rows_count > 0:
        errors.append(
            f"Detected {meta.malformed_rows_count} malformed row(s) with mismatched column counts (sample rows: {(meta.malformed_row_samples or [])[:5]})."
        )
    if empty_consumer_ids > 0:
        errors.append(f"Detected {empty_consumer_ids} record(s) with missing consumer ID.")
    if duplicate_consumer_ids > 0:
        warnings.append(
            f"Detected {duplicate_consumer_ids} duplicate consumer ID occurrence(s) (e.g., {', '.join(duplicate_consumer_samples[:5])})."
        )
    if duplicate_rows > 0:
        warnings.append(f"Detected {duplicate_rows} exact duplicate row(s).")
    if invalid_labels_count > 0:
        errors.append(
            f"Detected {invalid_labels_count} invalid FLAG value(s) outside {{0, 1}} (samples: {invalid_flag_samples[:5]})."
        )
    if missing_flag_count > 0:
        warnings.append(f"Detected {missing_flag_count} missing FLAG label(s).")

    total_missing_values = 0
    invalid_numeric_values = 0
    infinite_values = 0
    negative_values = 0
    columns_metadata: list[dict[str, Any]] = []

    for idx, col_name in enumerate(meta.headers):
        if col_name == cons_col:
            total_missing_values += empty_consumer_ids
            columns_metadata.append(
                {
                    "column_name": col_name,
                    "data_type": "string",
                    "is_required": True,
                    "missing_count": empty_consumer_ids,
                    "metadata": {
                        "role": "consumer_id",
                        "unique_count": distinct_consumers,
                        "invalid_numeric_count": 0,
                        "negative_count": 0,
                        "infinite_count": 0,
                        "quality_status": "Issue" if empty_consumer_ids > 0 else ("Warning" if duplicate_consumer_ids > 0 else "Healthy"),
                    },
                }
            )
            continue

        if col_name == flag_col:
            total_missing_values += missing_flag_count
            columns_metadata.append(
                {
                    "column_name": col_name,
                    "data_type": "smallint",
                    "is_required": True,
                    "missing_count": missing_flag_count,
                    "metadata": {
                        "role": "label",
                        "unique_count": len(col_uniques[idx]),
                        "invalid_labels_count": invalid_labels_count,
                        "negative_count": 0,
                        "infinite_count": 0,
                        "quality_status": "Issue" if invalid_labels_count > 0 else ("Warning" if missing_flag_count > 0 else "Healthy"),
                    },
                }
            )
            continue

        cm = col_missing_counts[idx]
        ci = col_invalid_counts[idx]
        cinf = col_inf_counts[idx]
        cn = col_neg_counts[idx]

        total_missing_values += cm
        invalid_numeric_values += ci
        infinite_values += cinf
        negative_values += cn

        if ci > 0 or cinf > 0 or cn > 0:
            q_status = "Issue"
        elif cm > 0:
            q_status = "Warning"
        else:
            q_status = "Healthy"

        columns_metadata.append(
            {
                "column_name": col_name,
                "data_type": "numeric",
                "is_required": False,
                "missing_count": cm,
                "metadata": {
                    "role": "consumption",
                    "unique_count": len(col_uniques[idx]),
                    "invalid_numeric_count": ci,
                    "infinite_count": cinf,
                    "negative_count": cn,
                    "quality_status": q_status,
                },
            }
        )

    if invalid_numeric_values > 0:
        warnings.append(
            f"Detected {invalid_numeric_values} non-numeric value(s) in consumption columns."
        )
    if infinite_values > 0:
        warnings.append(f"Detected {infinite_values} infinite value(s) in consumption columns.")
    if negative_values > 0:
        warnings.append(f"Detected {negative_values} negative consumption value(s).")

    total_cells = max(1, total_rows * total_columns)
    missing_pct = round((total_missing_values / total_cells) * 100.0, 4)
    problematic_cells = total_missing_values + invalid_numeric_values + infinite_values + invalid_labels_count
    completeness_pct = round(max(0.0, ((total_cells - problematic_cells) / total_cells) * 100.0), 4)

    is_valid_sgcc = (
        detected_format in {"sgcc_standard", "sgcc_mapped"}
        and len(meta.duplicate_headers) == 0
        and meta.malformed_rows_count == 0
        and empty_consumer_ids == 0
        and invalid_labels_count == 0
    )

    validation_summary = {
        "validation_scope": "full_dataset",
        "is_full_validation_complete": True,
        "detected_format": detected_format,
        "is_valid_sgcc": is_valid_sgcc,
        "identified_columns": {
            "consumer_id": cons_col,
            "flag": flag_col,
            "consumption_columns_count": len(consumption_cols),
            "sample_consumption_columns": consumption_cols[:10],
        },
        "duplicate_column_names": meta.duplicate_headers,
        "duplicate_consumer_ids_count": duplicate_consumer_ids,
        "duplicate_consumer_id_samples": duplicate_consumer_samples,
        "malformed_rows_count": meta.malformed_rows_count,
        "malformed_row_samples": meta.malformed_row_samples or [],
        "invalid_flag_count": invalid_labels_count,
        "invalid_flag_samples": invalid_flag_samples,
        "invalid_numeric_values_count": invalid_numeric_values,
        "infinite_values_count": infinite_values,
        "negative_consumption_values_count": negative_values,
        "missing_values_count": total_missing_values,
        "errors": errors,
        "warnings": warnings,
        "validated_at": datetime.now(timezone.utc).isoformat(),
    }

    quality_report = {
        "is_full_quality_complete": True,
        "total_records": total_rows,
        "total_consumers": distinct_consumers,
        "total_columns": total_columns,
        "consumption_columns_count": len(consumption_cols),
        "missing_values": total_missing_values,
        "missing_percentage": missing_pct,
        "completeness_percentage": completeness_pct,
        "duplicate_consumer_ids": duplicate_consumer_ids,
        "duplicate_rows": duplicate_rows,
        "invalid_numeric_values": invalid_numeric_values,
        "infinite_values": infinite_values,
        "invalid_labels": invalid_labels_count,
        "negative_values": negative_values,
        "normal_consumers_count": normal_consumers_count,
        "theft_consumers_count": theft_consumers_count,
        "missing_flag_count": missing_flag_count,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }

    return AnalysisBundle(
        is_valid_sgcc=is_valid_sgcc,
        validation_summary=validation_summary,
        quality_report=quality_report,
        columns_metadata=columns_metadata,
        cons_col=cons_col,
        flag_col=flag_col,
        consumption_cols=consumption_cols,
    )


def analyze_csv_dataset(
    raw_bytes: bytes,
    column_mapping: Optional[ColumnMappingConfig] = None,
    chunk_rows: int = 5000,
) -> AnalysisBundle:
    """Wrapper validating raw bytes via temporary file and chunked streaming."""
    with tempfile.NamedTemporaryFile(delete=False, suffix=".csv") as tmp:
        tmp.write(raw_bytes)
        tmp_path = Path(tmp.name)
    try:
        return analyze_csv_file(tmp_path, column_mapping=column_mapping, chunk_rows=chunk_rows)
    finally:
        tmp_path.unlink(missing_ok=True)


def preprocess_and_summarize_consumers_from_file(
    file_path: Path,
    config: PreprocessingConfigRequest,
    chunk_rows: int = 5000,
) -> PreprocessedDatasetResult:
    """
    Apply explicit, reproducible preprocessing chunk-by-chunk from disk CSV and compute
    consumer-level aggregate statistics for batch PostgreSQL insertion.
    Never converts missing values to zero unless config.missing_value_strategy == 'zero'.
    """
    meta, chunk_iter = _iter_csv_chunks(file_path, chunk_rows=chunk_rows)
    cons_col, flag_col, consumption_cols, detected_format, format_errors = _resolve_sgcc_columns(
        meta.headers, column_mapping=config.column_mapping
    )
    if format_errors or cons_col is None or not consumption_cols:
        raise CsvFormatError(
            "; ".join(format_errors) if format_errors else "Dataset does not match SGCC schema."
        )
    if meta.duplicate_headers:
        raise CsvFormatError(
            f"Duplicate column names detected: {', '.join(meta.duplicate_headers)}"
        )

    consumer_rows: list[dict[str, Any]] = []
    rejected_records: list[dict[str, Any]] = []
    seen_row_digests: set[bytes] = set()
    seen_consumers: set[str] = set()

    initial_rows = 0
    dropped_duplicate_rows = 0
    dropped_duplicate_consumers = 0
    invalid_numeric_cells = 0
    infinite_cells = 0
    negative_cells = 0
    imputed_cells_count = 0

    for start_line, df in chunk_iter:
        initial_rows += len(df)

        # 1. Duplicate row filtering (if explicitly enabled)
        if config.duplicate_strategy == "drop_duplicate_rows":
            keep_dup_mask: list[bool] = []
            for tup in df.itertuples(index=False, name=None):
                digest = hashlib.blake2b(
                    "\x1f".join(str(v) for v in tup).encode("utf-8", errors="ignore"),
                    digest_size=16,
                ).digest()
                if digest in seen_row_digests:
                    keep_dup_mask.append(False)
                    dropped_duplicate_rows += 1
                else:
                    seen_row_digests.add(digest)
                    keep_dup_mask.append(True)
            df = df[keep_dup_mask].reset_index(drop=True)
            if len(df) == 0:
                continue

        # 2. Consumer ID validation & duplicate consumer handling
        cons_series = df[cons_col].fillna("").astype(str).str.strip().tolist()
        keep_cid_indices: list[int] = []
        valid_cids: list[str] = []

        for idx, cid in enumerate(cons_series):
            if cid.lower() in MISSING_TOKENS:
                rejected_records.append(
                    {"row_index": start_line + idx, "consumer_number": None, "reason": "Missing consumer ID."}
                )
                continue
            if config.duplicate_strategy in {"keep_first_consumer", "drop_duplicate_rows"} and cid in seen_consumers:
                dropped_duplicate_consumers += 1
                continue
            seen_consumers.add(cid)
            keep_cid_indices.append(idx)
            valid_cids.append(cid)

        if not keep_cid_indices:
            continue
        df = df.iloc[keep_cid_indices].reset_index(drop=True)

        # 3. Validate FLAG values
        valid_flags: list[Optional[int]] = []
        flag_keep_indices: list[int] = []
        kept_cids: list[str] = []
        if flag_col:
            for idx, raw_flag in enumerate(df[flag_col].tolist()):
                kind, parsed_flag = _parse_flag_value(raw_flag)
                if kind == "invalid":
                    rejected_records.append(
                        {
                            "row_index": start_line + idx,
                            "consumer_number": valid_cids[idx],
                            "reason": f"Invalid FLAG value '{raw_flag}' (expected 0 or 1).",
                        }
                    )
                else:
                    valid_flags.append(parsed_flag)
                    flag_keep_indices.append(idx)
                    kept_cids.append(valid_cids[idx])
            if not flag_keep_indices:
                continue
            df = df.iloc[flag_keep_indices].reset_index(drop=True)
        else:
            valid_flags = [None] * len(df)
            kept_cids = valid_cids

        # 4. Vectorized chunk numeric matrix conversion (preserving raw missingness)
        matrix, miss_mat, inv_mat, inf_mat, neg_mat = _parse_numeric_block(df, consumption_cols)
        raw_missing_counts = np.sum(miss_mat, axis=1).astype(int)
        row_has_invalid = np.any(inv_mat, axis=1)

        invalid_numeric_cells += int(np.sum(inv_mat & ~inf_mat))
        infinite_cells += int(np.sum(inf_mat))
        negative_cells += int(np.sum(neg_mat))

        if config.negative_value_strategy == "clip_to_zero" and np.any(neg_mat):
            matrix = np.where(neg_mat, 0.0, matrix)
        elif config.negative_value_strategy == "set_missing" and np.any(neg_mat):
            matrix = np.where(neg_mat, np.nan, matrix)

        if config.invalid_numeric_strategy == "reject_row" and np.any(row_has_invalid):
            keep_mask = ~row_has_invalid
            for bad_idx in np.where(row_has_invalid)[0]:
                rejected_records.append(
                    {
                        "row_index": start_line + int(bad_idx),
                        "consumer_number": kept_cids[int(bad_idx)],
                        "reason": "Row contains unparseable or infinite numeric consumption value.",
                    }
                )
            if not np.any(keep_mask):
                continue
            matrix = matrix[keep_mask]
            raw_missing_counts = raw_missing_counts[keep_mask]
            kept_cids = [c for c, k in zip(kept_cids, keep_mask) if k]
            valid_flags = [f for f, k in zip(valid_flags, keep_mask) if k]

        # 5. Missing-value imputation ONLY when explicitly configured (warning-free on all-NaN rows)
        missing_mask = np.isnan(matrix)
        if config.missing_value_strategy == "mean":
            has_obs = ~np.all(missing_mask, axis=1)
            global_mean = float(np.mean(matrix[~missing_mask])) if np.any(~missing_mask) else 0.0
            row_fill = np.full(matrix.shape[0], global_mean, dtype=float)
            if np.any(has_obs):
                for r in np.where(has_obs)[0]:
                    row_vals = matrix[r]
                    row_fill[r] = float(np.mean(row_vals[~np.isnan(row_vals)]))
            imputed_cells_count += int(missing_mask.sum())
            matrix = np.where(missing_mask, row_fill[:, None], matrix)
        elif config.missing_value_strategy == "median":
            has_obs = ~np.all(missing_mask, axis=1)
            global_median = float(np.median(matrix[~missing_mask])) if np.any(~missing_mask) else 0.0
            row_fill = np.full(matrix.shape[0], global_median, dtype=float)
            if np.any(has_obs):
                for r in np.where(has_obs)[0]:
                    row_vals = matrix[r]
                    row_fill[r] = float(np.median(row_vals[~np.isnan(row_vals)]))
            imputed_cells_count += int(missing_mask.sum())
            matrix = np.where(missing_mask, row_fill[:, None], matrix)
        elif config.missing_value_strategy == "zero":
            imputed_cells_count += int(missing_mask.sum())
            matrix = np.where(missing_mask, 0.0, matrix)

        # 6. Append per-consumer aggregate summaries
        for idx in range(len(kept_cids)):
            row_vals = matrix[idx]
            observed = row_vals[~np.isnan(row_vals)]
            if len(observed) > 0:
                total_val = round(float(np.sum(observed)), 4)
                avg_val = round(float(np.mean(observed)), 4)
                min_val = round(float(np.min(observed)), 4)
                max_val = round(float(np.max(observed)), 4)
            else:
                total_val = None
                avg_val = None
                min_val = None
                max_val = None

            consumer_rows.append(
                {
                    "consumer_number": kept_cids[idx],
                    "theft_flag": valid_flags[idx],
                    "total_consumption": total_val,
                    "average_consumption": avg_val,
                    "minimum_consumption": min_val,
                    "maximum_consumption": max_val,
                    "missing_values_count": int(raw_missing_counts[idx]),
                }
            )

    if initial_rows == 0:
        raise CsvFormatError("CSV must contain a header row and at least one consumer record.")
    if len(consumer_rows) == 0:
        raise CsvFormatError("No valid consumer records remain after validation.")

    preprocessing_summary = {
        "detected_format": detected_format,
        "initial_rows": initial_rows,
        "processed_consumers_count": len(consumer_rows),
        "rejected_records_count": len(rejected_records),
        "rejected_record_samples": rejected_records[:25],
        "dropped_duplicate_rows": dropped_duplicate_rows,
        "dropped_duplicate_consumers": dropped_duplicate_consumers,
        "invalid_numeric_cells_detected": invalid_numeric_cells,
        "infinite_cells_detected": infinite_cells,
        "negative_cells_detected": negative_cells,
        "missing_value_strategy_applied": config.missing_value_strategy,
        "imputed_cells_count": imputed_cells_count,
        "negative_value_strategy_applied": config.negative_value_strategy,
        "invalid_numeric_strategy_applied": config.invalid_numeric_strategy,
        "duplicate_strategy_applied": config.duplicate_strategy,
        "consumption_columns_count": len(consumption_cols),
        "chunk_rows_used": chunk_rows,
        "applied_at": datetime.now(timezone.utc).isoformat(),
    }

    return PreprocessedDatasetResult(
        consumer_rows=consumer_rows,
        rejected_records=rejected_records,
        preprocessing_summary=preprocessing_summary,
    )


def preprocess_and_summarize_consumers(
    raw_bytes: bytes,
    config: PreprocessingConfigRequest,
    chunk_rows: int = 5000,
) -> PreprocessedDatasetResult:
    """Wrapper preprocessing raw bytes via temporary file and chunked streaming."""
    with tempfile.NamedTemporaryFile(delete=False, suffix=".csv") as tmp:
        tmp.write(raw_bytes)
        tmp_path = Path(tmp.name)
    try:
        return preprocess_and_summarize_consumers_from_file(tmp_path, config=config, chunk_rows=chunk_rows)
    finally:
        tmp_path.unlink(missing_ok=True)

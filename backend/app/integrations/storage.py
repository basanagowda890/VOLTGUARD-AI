import base64
import gzip
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import tempfile
import threading
import time
from typing import Callable, Optional
from uuid import UUID, uuid4

import httpx

from app.core.config import Settings
from app.core.logging import logger
from app.integrations.supabase import get_supabase_service_client

SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
SUPABASE_FREE_PLAN_MAX_BYTES = 50 * 1024 * 1024  # 52,428,800 bytes per single object on Free Plan
SINGLE_OBJECT_SAFE_MAX_BYTES = 45 * 1024 * 1024  # Split files > 45 MB into <= 40 MB private bucket parts
STORAGE_PART_BYTES = 40 * 1024 * 1024  # 40 MB per chunk part (safely under 50 MB Supabase limit)
TUS_THRESHOLD_BYTES = 6 * 1024 * 1024  # Use TUS resumable chunks for objects > 6 MB
GZIP_THRESHOLD_BYTES = 6 * 1024 * 1024  # Stream-compress CSVs > 6 MB (turns 167 MB CSV into ~25-35 MB)
TUS_CHUNK_SIZE = 6 * 1024 * 1024  # 6 MB chunks (Supabase recommended TUS chunk size)
MANIFEST_SUFFIX = ".manifest.json"
GZIP_SUFFIX = ".gz"


class StorageOperationError(RuntimeError):
    """Raised when private Supabase Storage operations fail."""


class StoragePayloadTooLargeError(StorageOperationError):
    """Raised when Supabase Storage rejects an object because it exceeds the plan limit."""


def sanitize_filename(original_filename: str) -> str:
    """Strip directory traversal components and normalize unsafe characters."""
    base_name = PurePosixPath(original_filename.replace("\\", "/")).name.strip()
    if not base_name:
        return "dataset.csv"
    cleaned = SAFE_FILENAME_RE.sub("_", base_name).strip("._")
    if not cleaned:
        cleaned = "dataset.csv"
    if not cleaned.lower().endswith(".csv"):
        cleaned = f"{cleaned}.csv"
    return cleaned[:160]


def build_dataset_storage_path(
    user_id: UUID | str,
    dataset_id: UUID | str,
    original_filename: str,
) -> str:
    """Generate a collision-free private storage key inside the datasets bucket."""
    safe_name = sanitize_filename(original_filename)
    unique_prefix = uuid4().hex[:12]
    return f"{user_id}/{dataset_id}/{unique_prefix}_{safe_name}"


def _is_payload_too_large_error(exc_or_text: Exception | str) -> bool:
    text = str(exc_or_text).lower()
    return "413" in text or "payload too large" in text or "maximum allowed size" in text or "maximum size exceeded" in text


def _upload_via_tus_resumable(
    *,
    storage_path: str,
    file_path: Path,
    file_size: int,
    bucket_name: str,
    content_type: str,
    settings: Settings,
) -> str:
    """
    Upload files > 6 MB using Supabase Storage's TUS resumable protocol in 6 MB chunks.
    Creation immediately validates Upload-Length against Supabase plan limits before sending chunks.
    """
    tus_endpoint = f"{settings.supabase_url.rstrip('/')}/storage/v1/upload/resumable"
    auth_headers = {
        "Authorization": f"Bearer {settings.supabase_secret_key}",
        "apikey": settings.supabase_secret_key,
        "Tus-Resumable": "1.0.0",
    }
    metadata_parts = [
        f"bucketName {base64.b64encode(bucket_name.encode('utf-8')).decode('ascii')}",
        f"objectName {base64.b64encode(storage_path.encode('utf-8')).decode('ascii')}",
        f"contentType {base64.b64encode((content_type or 'text/csv').encode('utf-8')).decode('ascii')}",
    ]
    create_headers = {
        **auth_headers,
        "Upload-Length": str(file_size),
        "Upload-Metadata": ",".join(metadata_parts),
        "x-upsert": "false",
    }

    with httpx.Client(timeout=httpx.Timeout(180.0, connect=20.0)) as http_client:
        create_resp = http_client.post(tus_endpoint, headers=create_headers)
        if create_resp.status_code == 413 or _is_payload_too_large_error(create_resp.text):
            raise StoragePayloadTooLargeError(
                f"Supabase Storage rejected this upload ({file_size:,} bytes): exceeds the current Supabase plan single-object limit (50 MB / {SUPABASE_FREE_PLAN_MAX_BYTES:,} bytes)."
            )
        if create_resp.status_code not in (200, 201):
            raise StorageOperationError(
                f"Supabase TUS upload initialization failed (HTTP {create_resp.status_code})."
            )

        upload_url = create_resp.headers.get("location")
        if not upload_url:
            raise StorageOperationError("Supabase TUS initialization did not return an upload Location URL.")

        offset = 0
        try:
            with file_path.open("rb") as fh:
                while offset < file_size:
                    fh.seek(offset)
                    chunk = fh.read(TUS_CHUNK_SIZE)
                    if not chunk:
                        break
                    patch_headers = {
                        **auth_headers,
                        "Upload-Offset": str(offset),
                        "Content-Type": "application/offset+octet-stream",
                    }
                    patch_resp = None
                    last_exc: Optional[Exception] = None
                    for attempt in range(3):
                        try:
                            patch_resp = http_client.patch(upload_url, headers=patch_headers, content=chunk)
                            break
                        except (httpx.TransportError, httpx.TimeoutException) as exc:
                            last_exc = exc
                            logger.warning(
                                "TUS PATCH retry %d/3 at offset %d (%s)",
                                attempt + 1,
                                offset,
                                type(exc).__name__,
                            )
                            time.sleep(1.0 * (attempt + 1))
                    if patch_resp is None:
                        raise StorageOperationError(
                            f"Network interruption uploading chunk at offset {offset} ({type(last_exc).__name__})."
                        ) from last_exc

                    if patch_resp.status_code == 413 or _is_payload_too_large_error(patch_resp.text):
                        raise StoragePayloadTooLargeError(
                            f"Supabase Storage rejected chunk at offset {offset} ({file_size:,} bytes exceeds plan limit)."
                        )
                    if patch_resp.status_code not in (200, 204):
                        raise StorageOperationError(
                            f"Supabase TUS chunk upload failed at offset {offset} (HTTP {patch_resp.status_code})."
                        )
                    next_offset = patch_resp.headers.get("upload-offset")
                    offset = int(next_offset) if next_offset is not None else offset + len(chunk)
        except Exception:
            # Clean up incomplete TUS upload resource on failure
            try:
                http_client.delete(upload_url, headers=auth_headers, timeout=10.0)
            except Exception:
                pass
            raise

    return storage_path


def _upload_single_local_file(
    *,
    storage_path: str,
    file_path: Path,
    file_size: int,
    bucket_name: str,
    content_type: str,
    settings: Settings,
) -> str:
    if file_size > TUS_THRESHOLD_BYTES:
        return _upload_via_tus_resumable(
            storage_path=storage_path,
            file_path=file_path,
            file_size=file_size,
            bucket_name=bucket_name,
            content_type=content_type,
            settings=settings,
        )

    client = get_supabase_service_client(settings)
    if client is None:
        raise StorageOperationError("Supabase Storage service client is not configured.")

    try:
        client.storage.from_(bucket_name).upload(
            path=storage_path,
            file=str(file_path),
            file_options={
                "content-type": content_type or "text/csv",
                "upsert": "false",
            },
        )
        return storage_path
    except Exception as exc:
        if _is_payload_too_large_error(exc):
            raise StoragePayloadTooLargeError(
                f"Supabase Storage rejected this upload ({file_size:,} bytes): exceeds the current Supabase plan single-object limit (50 MB / {SUPABASE_FREE_PLAN_MAX_BYTES:,} bytes)."
            ) from exc
        logger.error("Private storage upload failed for %s: %s", storage_path, type(exc).__name__)
        raise StorageOperationError(
            f"Unable to store dataset in private Supabase Storage bucket '{bucket_name}'."
        ) from exc


def _upload_chunked_dataset_file(
    *,
    storage_path: str,
    file_path: Path,
    file_size: int,
    bucket_name: str,
    compression: Optional[str] = None,
    settings: Settings,
) -> str:
    """
    Split files > 45 MB into 40 MB parts inside the private Supabase Storage bucket so files
    up to 500 MB (like the 167 MB SGCC dataset) fit within Supabase's 50 MB per-object limit.
    """
    uploaded_parts: list[str] = []
    part_idx = 0
    copy_buf = 4 * 1024 * 1024

    try:
        with file_path.open("rb") as src:
            while True:
                remaining = STORAGE_PART_BYTES
                part_path_local: Optional[Path] = None
                bytes_written = 0
                with tempfile.NamedTemporaryFile(delete=False, suffix=".part") as part_tmp:
                    part_path_local = Path(part_tmp.name)
                    while remaining > 0:
                        chunk = src.read(min(copy_buf, remaining))
                        if not chunk:
                            break
                        part_tmp.write(chunk)
                        bytes_written += len(chunk)
                        remaining -= len(chunk)

                try:
                    if bytes_written == 0:
                        break
                    part_key = f"{storage_path}.part{part_idx:04d}"
                    _upload_single_local_file(
                        storage_path=part_key,
                        file_path=part_path_local,
                        file_size=bytes_written,
                        bucket_name=bucket_name,
                        content_type="application/octet-stream",
                        settings=settings,
                    )
                    uploaded_parts.append(part_key)
                    part_idx += 1
                finally:
                    if part_path_local is not None:
                        part_path_local.unlink(missing_ok=True)

        manifest_key = f"{storage_path}{MANIFEST_SUFFIX}"
        manifest_bytes = json.dumps(
            {
                "chunked": True,
                "version": 1,
                "compression": compression,
                "total_bytes": file_size,
                "part_size_bytes": STORAGE_PART_BYTES,
                "parts": uploaded_parts,
            }
        ).encode("utf-8")
        upload_bucket_bytes(
            bucket_name=bucket_name,
            storage_path=manifest_key,
            content=manifest_bytes,
            content_type="application/json",
            settings=settings,
        )
        logger.info(
            "Stored chunked CSV (%d bytes) across %d private Supabase Storage parts (%s)",
            file_size,
            len(uploaded_parts),
            manifest_key,
        )
        return manifest_key
    except Exception:
        if uploaded_parts:
            client = get_supabase_service_client(settings)
            if client is not None:
                try:
                    client.storage.from_(bucket_name).remove(uploaded_parts)
                except Exception:
                    pass
        raise


def _gzip_file_streaming(src_path: Path) -> tuple[Path, int]:
    """Stream-compress a CSV file to a temporary .gz file using fast level-3 gzip."""
    with tempfile.NamedTemporaryFile(delete=False, suffix=".csv.gz") as raw_tmp:
        gz_path = Path(raw_tmp.name)
    try:
        with src_path.open("rb") as src, gzip.open(gz_path, "wb", compresslevel=3) as gz_out:
            shutil.copyfileobj(src, gz_out, length=1024 * 1024)
        return gz_path, gz_path.stat().st_size
    except Exception:
        gz_path.unlink(missing_ok=True)
        raise


def upload_dataset_file(
    storage_path: str,
    file_path: Path,
    content_type: str = "text/csv",
    settings: Optional[Settings] = None,
) -> str:
    """
    Upload a temporary CSV file on disk into the private Supabase Storage bucket.
    CSVs > 6 MB are stream-compressed via gzip first (typically shrinking 167 MB -> ~25-35 MB),
    and any payload still > 45 MB is split into 40 MB private parts + manifest.
    """
    cfg = settings
    if cfg is None or not cfg.supabase_url or not cfg.supabase_secret_key:
        raise StorageOperationError("Supabase Storage service client is not configured.")

    bucket_name = cfg.dataset_storage_bucket
    file_size = file_path.stat().st_size if file_path.exists() else 0

    if file_size > GZIP_THRESHOLD_BYTES:
        gz_path, gz_size = _gzip_file_streaming(file_path)
        try:
            if gz_size < file_size:
                logger.info(
                    "Gzipped CSV for fast private storage upload: %d -> %d bytes (%.1f%% reduction)",
                    file_size,
                    gz_size,
                    (1.0 - gz_size / max(1, file_size)) * 100.0,
                )
                gz_key = f"{storage_path}{GZIP_SUFFIX}"
                if gz_size > SINGLE_OBJECT_SAFE_MAX_BYTES:
                    return _upload_chunked_dataset_file(
                        storage_path=gz_key,
                        file_path=gz_path,
                        file_size=gz_size,
                        bucket_name=bucket_name,
                        compression="gzip",
                        settings=cfg,
                    )
                return _upload_single_local_file(
                    storage_path=gz_key,
                    file_path=gz_path,
                    file_size=gz_size,
                    bucket_name=bucket_name,
                    content_type="application/gzip",
                    settings=cfg,
                )
        finally:
            gz_path.unlink(missing_ok=True)

    if file_size > SINGLE_OBJECT_SAFE_MAX_BYTES:
        return _upload_chunked_dataset_file(
            storage_path=storage_path,
            file_path=file_path,
            file_size=file_size,
            bucket_name=bucket_name,
            compression=None,
            settings=cfg,
        )

    return _upload_single_local_file(
        storage_path=storage_path,
        file_path=file_path,
        file_size=file_size,
        bucket_name=bucket_name,
        content_type=content_type,
        settings=cfg,
    )


def upload_dataset_bytes(
    storage_path: str,
    content: bytes,
    content_type: str = "text/csv",
    settings: Optional[Settings] = None,
) -> str:
    """Convenience helper for small in-memory payloads; writes via temp file and cleans up."""
    with tempfile.NamedTemporaryFile(delete=False, suffix=".csv") as tmp:
        tmp.write(content)
        tmp_path = Path(tmp.name)
    try:
        return upload_dataset_file(
            storage_path=storage_path,
            file_path=tmp_path,
            content_type=content_type,
            settings=settings,
        )
    finally:
        tmp_path.unlink(missing_ok=True)


def _gunzip_to_csv_tempfile(gz_path: Path) -> Path:
    with tempfile.NamedTemporaryFile(delete=False, suffix=".csv") as out_tmp:
        csv_path = Path(out_tmp.name)
    try:
        with gzip.open(gz_path, "rb") as gz_in, csv_path.open("wb") as csv_out:
            shutil.copyfileobj(gz_in, csv_out, length=1024 * 1024)
        return csv_path
    except Exception:
        csv_path.unlink(missing_ok=True)
        raise
    finally:
        gz_path.unlink(missing_ok=True)


def download_dataset_to_tempfile(
    storage_path: str,
    settings: Optional[Settings] = None,
) -> Path:
    """Download private Supabase Storage object (single, gzipped, or chunked manifest) into a temporary CSV file."""
    cfg = settings
    client = get_supabase_service_client(cfg)
    if client is None:
        raise StorageOperationError("Supabase Storage service client is not configured.")

    bucket_name = cfg.dataset_storage_bucket if cfg else "datasets"
    try:
        if storage_path.endswith(MANIFEST_SUFFIX):
            manifest_raw = client.storage.from_(bucket_name).download(storage_path)
            manifest = json.loads(bytes(manifest_raw).decode("utf-8"))
            parts = manifest.get("parts") or []
            if not parts:
                raise StorageOperationError("Chunked dataset manifest has no stored parts.")
            is_gzip = manifest.get("compression") == "gzip" or storage_path.endswith(
                f"{GZIP_SUFFIX}{MANIFEST_SUFFIX}"
            )
            with tempfile.NamedTemporaryFile(delete=False, suffix=".csv.gz" if is_gzip else ".csv") as tmp:
                assembled_path = Path(tmp.name)
                try:
                    for part_key in parts:
                        part_bytes = client.storage.from_(bucket_name).download(part_key)
                        tmp.write(part_bytes)
                        del part_bytes
                except Exception:
                    assembled_path.unlink(missing_ok=True)
                    raise
            return _gunzip_to_csv_tempfile(assembled_path) if is_gzip else assembled_path

        data = client.storage.from_(bucket_name).download(storage_path)
        if not isinstance(data, (bytes, bytearray)):
            raise StorageOperationError("Storage download returned non-binary payload.")

        if storage_path.endswith(GZIP_SUFFIX):
            with tempfile.NamedTemporaryFile(delete=False, suffix=".csv.gz") as gz_tmp:
                gz_tmp.write(data)
                gz_path = Path(gz_tmp.name)
            del data
            return _gunzip_to_csv_tempfile(gz_path)

        with tempfile.NamedTemporaryFile(delete=False, suffix=".csv") as tmp:
            tmp.write(data)
            return Path(tmp.name)
    except StorageOperationError:
        raise
    except Exception as exc:
        logger.error("Private storage download failed for %s: %s", storage_path, type(exc).__name__)
        raise StorageOperationError(
            f"Unable to retrieve dataset from private Supabase Storage ({type(exc).__name__})."
        ) from exc


_DATASET_CACHE_DIR = Path(tempfile.gettempdir()) / "voltguard_dataset_csv_cache"
_DATASET_CACHE_MAX_FILES = 3
_CACHE_LOCKS_GUARD = threading.Lock()
_CACHE_LOCKS: dict[str, threading.Lock] = {}


def _get_cache_lock(key: str) -> threading.Lock:
    with _CACHE_LOCKS_GUARD:
        lock = _CACHE_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _CACHE_LOCKS[key] = lock
        return lock


def is_cached_dataset_path(file_path: Path) -> bool:
    """Return True when file_path points inside the managed shared dataset CSV cache."""
    try:
        return file_path.resolve().parent == _DATASET_CACHE_DIR.resolve()
    except Exception:
        return False


def get_feature_cache_path(csv_path: Path, missing_strategy: str) -> Path:
    """Return the companion extracted-feature cache path inside _DATASET_CACHE_DIR."""
    safe_strategy = SAFE_FILENAME_RE.sub("_", str(missing_strategy or "median"))[:24]
    return csv_path.with_name(f"{csv_path.stem}_{safe_strategy}_features.joblib")


def invalidate_dataset_cache(storage_path: str) -> None:
    """Remove a cached CSV and any companion extracted-feature caches when a dataset is deleted."""
    if not storage_path:
        return
    cache_key = hashlib.sha256(storage_path.encode("utf-8")).hexdigest()[:24]
    cached_file = _DATASET_CACHE_DIR / f"{cache_key}.csv"
    with _get_cache_lock(cache_key):
        cached_file.unlink(missing_ok=True)
        for feat_file in _DATASET_CACHE_DIR.glob(f"{cache_key}_*_features.joblib"):
            feat_file.unlink(missing_ok=True)


def get_or_cache_dataset_csv(
    storage_path: str,
    settings: Optional[Settings] = None,
    *,
    downloader: Optional[Callable[..., Path]] = None,
) -> Path:
    """
    Download and decompress a private dataset CSV once into a thread-safe LRU temp cache
    (max 3 datasets) so repeated downloads, consumer charts, and ML runs never stall on
    150+ second Supabase Storage re-downloads.
    """
    if downloader is not None and downloader is not download_dataset_to_tempfile:
        return downloader(storage_path, settings=settings)

    cache_key = hashlib.sha256(storage_path.encode("utf-8")).hexdigest()[:24]
    _DATASET_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached_file = _DATASET_CACHE_DIR / f"{cache_key}.csv"
    dl_fn = download_dataset_to_tempfile

    with _get_cache_lock(cache_key):
        if cached_file.exists() and cached_file.stat().st_size > 0:
            cached_file.touch()
            return cached_file

        tmp_path = dl_fn(storage_path, settings=settings)
        try:
            shutil.move(str(tmp_path), str(cached_file))
        except Exception:
            if tmp_path.exists():
                shutil.copyfile(str(tmp_path), str(cached_file))
                tmp_path.unlink(missing_ok=True)

        cached_entries = sorted(
            _DATASET_CACHE_DIR.glob("*.csv"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for stale in cached_entries[_DATASET_CACHE_MAX_FILES:]:
            stale.unlink(missing_ok=True)
            for feat_file in _DATASET_CACHE_DIR.glob(f"{stale.stem}_*_features.joblib"):
                feat_file.unlink(missing_ok=True)

        return cached_file


def download_dataset_bytes(
    storage_path: str,
    settings: Optional[Settings] = None,
) -> bytes:
    """Download raw CSV bytes from private Supabase Storage (cleans up temp file)."""
    tmp_path = download_dataset_to_tempfile(storage_path, settings=settings)
    try:
        return tmp_path.read_bytes()
    finally:
        tmp_path.unlink(missing_ok=True)


def delete_dataset_object(
    storage_path: str,
    settings: Optional[Settings] = None,
) -> bool:
    """Delete an object (or all chunk parts + manifest) from private Supabase Storage."""
    invalidate_dataset_cache(storage_path)
    bucket_name = settings.dataset_storage_bucket if settings else "datasets"
    if storage_path.endswith(MANIFEST_SUFFIX):
        client = get_supabase_service_client(settings)
        if client is None:
            return False
        try:
            manifest_raw = client.storage.from_(bucket_name).download(storage_path)
            manifest = json.loads(bytes(manifest_raw).decode("utf-8"))
            keys = list(manifest.get("parts") or []) + [storage_path]
            client.storage.from_(bucket_name).remove(keys)
            return True
        except Exception as exc:
            logger.warning("Chunked storage cleanup failed (%s/%s): %s", bucket_name, storage_path, type(exc).__name__)
            return delete_bucket_object(bucket_name=bucket_name, storage_path=storage_path, settings=settings)

    return delete_bucket_object(
        bucket_name=bucket_name,
        storage_path=storage_path,
        settings=settings,
    )


def upload_bucket_bytes(
    *,
    bucket_name: str,
    storage_path: str,
    content: bytes,
    content_type: str = "application/octet-stream",
    settings: Optional[Settings] = None,
) -> str:
    """Upload raw bytes to a private Supabase Storage bucket (e.g. 'reports')."""
    client = get_supabase_service_client(settings)
    if client is None:
        raise StorageOperationError("Supabase Storage service client is not configured.")
    try:
        client.storage.from_(bucket_name).upload(
            path=storage_path,
            file=content,
            file_options={
                "content-type": content_type,
                "upsert": "false",
            },
        )
        return storage_path
    except Exception as exc:
        logger.error("Bucket upload failed (%s/%s): %s", bucket_name, storage_path, type(exc).__name__)
        raise StorageOperationError(
            f"Unable to upload artifact to private Supabase Storage bucket '{bucket_name}'."
        ) from exc


def download_bucket_bytes(
    *,
    bucket_name: str,
    storage_path: str,
    settings: Optional[Settings] = None,
) -> bytes:
    """Download bytes from a private Supabase Storage bucket."""
    client = get_supabase_service_client(settings)
    if client is None:
        raise StorageOperationError("Supabase Storage service client is not configured.")
    try:
        data = client.storage.from_(bucket_name).download(storage_path)
        if not isinstance(data, (bytes, bytearray)):
            raise StorageOperationError("Storage download returned non-binary payload.")
        return bytes(data)
    except StorageOperationError:
        raise
    except Exception as exc:
        logger.error("Bucket download failed (%s/%s): %s", bucket_name, storage_path, type(exc).__name__)
        raise StorageOperationError(
            f"Unable to retrieve artifact from private Supabase Storage bucket '{bucket_name}'."
        ) from exc


def delete_bucket_object(
    *,
    bucket_name: str,
    storage_path: str,
    settings: Optional[Settings] = None,
) -> bool:
    """Delete an object from a private Supabase Storage bucket."""
    client = get_supabase_service_client(settings)
    if client is None:
        return False
    try:
        client.storage.from_(bucket_name).remove([storage_path])
        return True
    except Exception as exc:
        logger.warning("Private storage cleanup failed (%s/%s): %s", bucket_name, storage_path, type(exc).__name__)
        return False

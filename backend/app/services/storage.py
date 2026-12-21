from __future__ import annotations

import shutil
import time
from pathlib import Path
from typing import Iterator

import boto3
from botocore.config import Config as BotoConfig

from app.config import get_config


def storage_driver() -> str:
    return get_config().storage_driver


def is_drive_key(key: str) -> bool:
    return key.startswith("gdrive:")


def is_blob_key(key: str) -> bool:
    return key.startswith("blob:") or key.startswith("https://")


def local_root() -> Path:
    root = get_config().default_storage_dir
    root.mkdir(parents=True, exist_ok=True)
    return root


def assert_safe_key(key: str) -> str:
    cleaned = key.strip().lstrip("/")
    if not cleaned or ".." in cleaned.split("/"):
        raise ValueError(f"Unsafe storage key: {key}")
    return cleaned


def local_path_for(key: str) -> Path:
    safe = assert_safe_key(key)
    root = local_root()
    target = (root / safe).resolve()
    if not str(target).startswith(str(root)):
        raise ValueError("Storage key escaped STORAGE_DIR.")
    return target


def _s3_client():
    cfg = get_config()
    endpoint = cfg.r2_endpoint or (
        f"https://{cfg.r2_account_id}.r2.cloudflarestorage.com" if cfg.r2_account_id else ""
    )
    return boto3.client(
        "s3",
        endpoint_url=endpoint or None,
        aws_access_key_id=cfg.r2_access_key_id,
        aws_secret_access_key=cfg.r2_secret_access_key,
        config=BotoConfig(signature_version="s3v4"),
    )


def put_file(key: str, src_path: Path, content_type: str = "application/octet-stream") -> str:
    safe = assert_safe_key(key)
    driver = storage_driver()
    if driver == "r2":
        cfg = get_config()
        _s3_client().upload_file(
            str(src_path),
            cfg.r2_bucket,
            safe,
            ExtraArgs={"ContentType": content_type},
        )
        return safe
    dest = local_path_for(safe)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if src_path.resolve() != dest.resolve():
        shutil.copy2(src_path, dest)
    return safe


def resolve_local_file(key: str) -> Path | None:
    if not key or is_drive_key(key):
        return None
    driver = storage_driver()
    if driver == "r2":
        cfg = get_config()
        cache = local_root() / "_cache" / assert_safe_key(key)
        cache.parent.mkdir(parents=True, exist_ok=True)
        if not cache.exists():
            _s3_client().download_file(cfg.r2_bucket, assert_safe_key(key), str(cache))
        return cache
    target = local_path_for(key)
    return target if target.exists() else None


def delete_key(key: str) -> None:
    if not key:
        return
    if is_drive_key(key):
        return
    if storage_driver() == "r2":
        try:
            _s3_client().delete_object(Bucket=get_config().r2_bucket, Key=assert_safe_key(key))
        except Exception:
            pass
        return
    try:
        path = local_path_for(key)
        if path.exists():
            path.unlink()
    except Exception:
        pass


def iter_file_range(path: Path, start: int, end: int, chunk_size: int = 1024 * 256) -> Iterator[bytes]:
    with path.open("rb") as fh:
        fh.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            chunk = fh.read(min(chunk_size, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def disk_free_bytes(path: Path | None = None) -> int:
    candidates = [path] if path is not None else [get_config().default_storage_dir, Path("/tmp")]
    for candidate in candidates:
        try:
            probe = candidate if candidate.exists() else candidate.parent
            while not probe.exists() and probe != probe.parent:
                probe = probe.parent
            return shutil.disk_usage(probe).free
        except OSError:
            continue
    return 0


def cleanup_temp_files(max_age_hours: float = 6.0) -> int:
    tmp_dir = local_root() / "tmp"
    if not tmp_dir.exists():
        return 0
    cutoff = time.time() - max_age_hours * 3600.0
    removed = 0
    for item in tmp_dir.rglob("*"):
        try:
            if item.is_file() and item.stat().st_mtime < cutoff:
                item.unlink()
                removed += 1
        except Exception:
            continue
    return removed


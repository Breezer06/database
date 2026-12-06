"""公共工具。"""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from pathlib import Path


def now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


STORAGE_DIR = Path(__file__).resolve().parent.parent / "storage"


def save_file(father_id: int, version_no: int, filename: str, data: bytes) -> str:
    """按"材料编号/版本号"存放，与数据库 storage_key 对应。"""
    d = STORAGE_DIR / str(father_id) / str(version_no)
    d.mkdir(parents=True, exist_ok=True)
    safe = Path(filename).name or "file.bin"
    path = d / safe
    path.write_bytes(data)
    return str(path.relative_to(STORAGE_DIR)).replace("\\", "/")

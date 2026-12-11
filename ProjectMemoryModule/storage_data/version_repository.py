import hashlib
import threading
from contextlib import contextmanager
from datetime import datetime
import json
import os
import re
import tempfile

from pathlib import Path

from .version_models import (
    DeltaOperation,
    MemoryDelta,
    VersionRecord,
)


ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


class VersionRepository:
    """Abstract interface for version storage."""

    def memory_lock(self, memory_id: str):
        raise NotImplementedError
    
    def save_version(self, version: VersionRecord) -> None:
        raise NotImplementedError

    def get_version(
        self,
        memory_id: str,
        version_id: str
    ) -> VersionRecord | None:
        raise NotImplementedError

    def list_versions(self, memory_id: str) -> list[VersionRecord]:
        raise NotImplementedError

    def get_latest_version_id(self, memory_id: str) -> str | None:
        raise NotImplementedError

    def set_latest_version_id(
        self,
        memory_id: str,
        version_id: str
    ) -> None:
        raise NotImplementedError


class LocalVersionRepository(VersionRepository):
    _thread_locks: dict[str, threading.RLock] = {}
    _thread_locks_guard = threading.Lock()

    def __init__(self, root: str | Path):
        self.root = Path(root).expanduser().resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.locks_dir = self.root / ".locks"
        self.locks_dir.mkdir(parents=True, exist_ok=True)

        if not self.locks_dir.resolve().is_relative_to(self.root):
            raise ValueError("Lock directory escapes repository root.")

    @contextmanager
    def memory_lock(self, memory_id: str):
        self._validate_id(memory_id, "memory ID")

        lock_name = hashlib.sha256(
            memory_id.encode("utf-8")
        ).hexdigest()

        lock_path = self.locks_dir / f"{lock_name}.lock"
        lock_key = str(lock_path.resolve())

        with self._thread_locks_guard:
            thread_lock = self._thread_locks.setdefault(
                lock_key,
                threading.RLock()
            )

        with thread_lock:
            with lock_path.open("a+b") as lock_file:
                if os.name == "nt":
                    import msvcrt

                    lock_file.seek(0)

                    if os.fstat(lock_file.fileno()).st_size == 0:
                        lock_file.write(b"\0")
                        lock_file.flush()

                    lock_file.seek(0)
                    msvcrt.locking(
                        lock_file.fileno(),
                        msvcrt.LK_LOCK,
                        1
                    )

                    try:
                        yield
                    finally:
                        lock_file.seek(0)
                        msvcrt.locking(
                            lock_file.fileno(),
                            msvcrt.LK_UNLCK,
                            1
                        )

                else:
                    import fcntl

                    fcntl.flock(
                        lock_file.fileno(),
                        fcntl.LOCK_EX
                    )

                    try:
                        yield
                    finally:
                        fcntl.flock(
                            lock_file.fileno(),
                            fcntl.LOCK_UN
                        )
        
    @staticmethod
    def _validate_id(value: str, name: str) -> None:
        if not isinstance(value, str) or not ID_PATTERN.fullmatch(value):
            raise ValueError(f"Invalid {name}.")

    def _get_memory_dir(self, memory_id: str) -> Path:
        self._validate_id(memory_id, "memory ID")

        path = (self.root / memory_id).resolve()

        if not path.is_relative_to(self.root):
            raise ValueError("Path outside repository root.")

        return path

    def _write_json(self, path: Path, data: dict) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)

        temporary_path = None

        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=path.parent,
                prefix=".staging-",
                suffix=".tmp",
                delete=False
            ) as file:
                temporary_path = Path(file.name)

                json.dump(data, file, indent=2)
                file.flush()
                os.fsync(file.fileno())

            os.replace(temporary_path, path)

        finally:
            if temporary_path and temporary_path.exists():
                temporary_path.unlink()

    @staticmethod
    def _serialize(version: VersionRecord) -> dict:
        delta_data = None

        if version.delta is not None:
            delta_data = {
                "base_hash": version.delta.base_hash,
                "result_hash": version.delta.result_hash,
                "operations": [
                    {
                        "start": operation.start,
                        "delete_count": operation.delete_count,
                        "insert_lines": operation.insert_lines,
                    }
                    for operation in version.delta.operations
                ],
            }

        return {
            "id": version.id,
            "memory_id": version.memory_id,
            "version_number": version.version_number,
            "parent_version_id": version.parent_version_id,
            "restored_from": version.restored_from,
            "transaction_id": version.transaction_id,
            "created_at": version.created_at.isoformat(),
            "content_hash": version.content_hash,
            "change_type": version.change_type,
            "snapshot_content": version.snapshot_content,
            "delta": delta_data,
        }

    @staticmethod
    def _deserialize(data: dict) -> VersionRecord:
        if not isinstance(data, dict):
            raise ValueError("Invalid version data.")

        delta_data = data.get("delta")
        delta = None

        if delta_data is not None:
            if not isinstance(delta_data, dict):
                raise ValueError("Invalid delta data.")

            delta = MemoryDelta(
                base_hash=delta_data["base_hash"],
                result_hash=delta_data["result_hash"],
                operations=[
                    DeltaOperation(
                        start=operation["start"],
                        delete_count=operation["delete_count"],
                        insert_lines=operation["insert_lines"],
                    )
                    for operation in delta_data["operations"]
                ],
            )

        return VersionRecord(
            id=data["id"],
            memory_id=data["memory_id"],
            version_number=data["version_number"],
            parent_version_id=data.get("parent_version_id"),
            restored_from=data.get("restored_from"),
            transaction_id=data.get("transaction_id"),
            created_at=datetime.fromisoformat(data["created_at"]),
            content_hash=data["content_hash"],
            change_type=data["change_type"],
            snapshot_content=data.get("snapshot_content"),
            delta=delta,
        )

    def save_version(self, version: VersionRecord) -> None:
        if not isinstance(version, VersionRecord):
            raise TypeError("Expected VersionRecord.")

        memory_dir = self._get_memory_dir(version.memory_id)
        versions_dir = memory_dir / "versions"
        versions_dir.mkdir(parents=True, exist_ok=True)

        self._validate_id(version.id, "version ID")

        version_path = versions_dir / f"{version.id}.json"

        if version_path.exists():
            raise FileExistsError("Version already exists.")

        self._write_json(
            version_path,
            self._serialize(version)
        )

    def get_version(
        self,
        memory_id: str,
        version_id: str
    ) -> VersionRecord | None:
        self._validate_id(version_id, "version ID")

        path = (
            self._get_memory_dir(memory_id)
            / "versions"
            / f"{version_id}.json"
        )

        if not path.is_file():
            return None

        data = json.loads(path.read_text(encoding="utf-8"))
        version = self._deserialize(data)

        if version.memory_id != memory_id or version.id != version_id:
            raise ValueError("Version identity mismatch.")

        return version

    def list_versions(self, memory_id: str) -> list[VersionRecord]:
        versions_dir = self._get_memory_dir(memory_id) / "versions"

        if not versions_dir.is_dir():
            return []

        versions = [
            self._deserialize(json.loads(path.read_text(encoding="utf-8")))
            for path in versions_dir.glob("*.json")
        ]

        for version in versions:
            if version.memory_id != memory_id:
                raise ValueError("Version identity mismatch.")

            if not (versions_dir / f"{version.id}.json").is_file():
                raise ValueError("Version filename mismatch.")

        return sorted(
            versions,
            key=lambda item: item.version_number
        )

    def get_latest_version_id(self, memory_id: str) -> str | None:
        path = self._get_memory_dir(memory_id) / "latest.json"

        if not path.is_file():
            return None

        data = json.loads(path.read_text(encoding="utf-8"))

        if not isinstance(data, dict):
            raise ValueError("Invalid latest version pointer.")

        version_id = data.get("version_id")

        self._validate_id(version_id, "version ID")
        return version_id

    def set_latest_version_id(
        self,
        memory_id: str,
        version_id: str
    ) -> None:
        self._validate_id(version_id, "version ID")

        if self.get_version(memory_id, version_id) is None:
            raise ValueError("Cannot select a nonexistent version.")

        self._write_json(
            self._get_memory_dir(memory_id) / "latest.json",
            {"version_id": version_id}
        )

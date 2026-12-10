
import json
import os
import re
import shutil
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from ..models import MemoryEntry, MemoryScope, MemoryRelationship
from .base import StorageProvider
from .recovery import StorageRecovery


class LocalStorage(StorageProvider):
    """Local filesystem storage provider for PMM."""

    _ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")

    # Prevent concurrent operations on the same memory inside this process.
    _thread_locks: dict[str, threading.RLock] = {}
    _thread_locks_guard = threading.Lock()

    def __init__(self, root: str | Path):
        self.root = Path(root).expanduser().resolve()
        self.global_dir = self.root / "global"
        self.projects_dir = self.root / "projects"
        self.locks_dir = self.root / ".locks"

        self.global_dir.mkdir(parents=True, exist_ok=True)
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self.locks_dir.mkdir(parents=True, exist_ok=True)

    @classmethod
    def _validate_id(cls, value: str, field_name: str) -> None:
        if not isinstance(value, str):
            raise ValueError(f"{field_name} must be a string.")

        if not cls._ID_PATTERN.fullmatch(value):
            raise ValueError(f"Invalid {field_name}: {value!r}")

    def _get_entry_dir(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None = None,
    ) -> Path:
        self._validate_id(memory_id, "memory_id")

        if scope == MemoryScope.GLOBAL:
            if project_id is not None:
                raise ValueError(
                    "Global memory cannot have a project_id."
                )
            base_dir = self.global_dir

        elif scope == MemoryScope.PROJECT:
            if project_id is None:
                raise ValueError(
                    "Project memory requires a project_id."
                )

            self._validate_id(project_id, "project_id")
            base_dir = self.projects_dir / project_id

        else:
            raise ValueError("Unsupported memory scope.")

        resolved_base = base_dir.resolve()
        resolved_entry = (base_dir / memory_id).resolve()

        if not resolved_entry.is_relative_to(resolved_base):
            raise ValueError(
                "Storage path escapes its allowed directory."
            )

        return resolved_entry

    def _get_lock_key(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None,
    ) -> str:
        # Scope and project are included to avoid cross-project collisions.
        return f"{scope.value}:{project_id or ''}:{memory_id}"

    @contextmanager
    def _memory_lock(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None = None,
    ):
        """
        Acquire a thread lock and an OS-level file lock.

        The file lock coordinates separate processes.
        """
        key = self._get_lock_key(memory_id, scope, project_id)

        with self._thread_locks_guard:
            thread_lock = self._thread_locks.setdefault(
                key, threading.RLock()
            )

        with thread_lock:
            lock_name = f"{uuid4().hex}.lock"
            # Stable lock filename for the same memory.
            lock_name = f"{__import__('hashlib').sha256(key.encode()).hexdigest()}.lock"
            lock_path = self.locks_dir / lock_name

            with lock_path.open("a+b") as lock_file:
                if os.name == "nt":
                    import msvcrt

                    lock_file.seek(0)
                    if lock_file.read(1) == b"":
                        lock_file.write(b"\0")
                        lock_file.flush()

                    lock_file.seek(0)
                    msvcrt.locking(
                        lock_file.fileno(),
                        msvcrt.LK_LOCK,
                        1,
                    )

                    try:
                        yield
                    finally:
                        lock_file.seek(0)
                        msvcrt.locking(
                            lock_file.fileno(),
                            msvcrt.LK_UNLCK,
                            1,
                        )
                else:
                    import fcntl

                    fcntl.flock(
                        lock_file.fileno(),
                        fcntl.LOCK_EX,
                    )

                    try:
                        yield
                    finally:
                        fcntl.flock(
                            lock_file.fileno(),
                            fcntl.LOCK_UN,
                        )

    def _serialize(self, memory: MemoryEntry) -> dict:
        return {
            "id": memory.id,
            "scope": memory.scope.value,
            "project_id": memory.project_id,
            "metadata": memory.metadata,
            "relationships": [
                {
                    "target_id": relationship.target_id,
                    "relation_type": relationship.relation_type,
                }
                for relationship in memory.relationships
            ],
            "created_at": memory.created_at.isoformat(),
            "updated_at": memory.updated_at.isoformat(),
        }

    def _deserialize(
        self,
        metadata: dict,
        content: str,
    ) -> MemoryEntry:
        return MemoryEntry(
            id=metadata["id"],
            content=content,
            scope=MemoryScope(metadata["scope"]),
            project_id=metadata["project_id"],
            metadata=metadata["metadata"],
            relationships=[
                MemoryRelationship(**item)
                for item in metadata["relationships"]
            ],
            created_at=datetime.fromisoformat(metadata["created_at"]),
            updated_at=datetime.fromisoformat(metadata["updated_at"]),
        )

    @staticmethod
    def _fsync_directory(directory: Path) -> None:
        """Best-effort directory fsync on platforms that support it."""
        if os.name == "nt":
            return

        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def _write_entry(
        self,
        entry_dir: Path,
        memory: MemoryEntry,
    ) -> None:
        entry_dir.mkdir(parents=True, exist_ok=True)

        generations_dir = entry_dir / "generations"
        generations_dir.mkdir(exist_ok=True)

        generation_id = uuid4().hex
        staging_dir = generations_dir / f".staging-{generation_id}"
        generation_dir = generations_dir / generation_id

        pointer_temp = entry_dir / f".current-{generation_id}.tmp"
        pointer_path = entry_dir / "current.json"

        try:
            staging_dir.mkdir()

            metadata_path = staging_dir / "metadata.json"
            content_path = staging_dir / "content.md"

            with metadata_path.open("w", encoding="utf-8") as file:
                json.dump(
                    self._serialize(memory),
                    file,
                    ensure_ascii=False,
                    indent=4,
                )
                file.flush()
                os.fsync(file.fileno())

            with content_path.open("w", encoding="utf-8") as file:
                file.write(memory.content)
                file.flush()
                os.fsync(file.fileno())

            self._fsync_directory(staging_dir)

            os.replace(staging_dir, generation_dir)
            self._fsync_directory(generations_dir)

            with pointer_temp.open("w", encoding="utf-8") as file:
                json.dump({"generation": generation_id}, file)
                file.flush()
                os.fsync(file.fileno())

            os.replace(pointer_temp, pointer_path)
            self._fsync_directory(entry_dir)

        finally:
            if staging_dir.exists():
                shutil.rmtree(staging_dir)

            if pointer_temp.exists():
                pointer_temp.unlink()

    def create_memory(self, memory: MemoryEntry) -> None:
        entry_dir = self._get_entry_dir(
            memory.id,
            memory.scope,
            memory.project_id,
        )

        with self._memory_lock(
            memory.id,
            memory.scope,
            memory.project_id,
        ):
            if entry_dir.exists():
                raise FileExistsError(
                    f"Memory already exists: {memory.id}"
                )

            self._write_entry(entry_dir, memory)

    def read_memory(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None = None,
    ) -> MemoryEntry | None:
        entry_dir = self._get_entry_dir(
            memory_id,
            scope,
            project_id,
        )

        pointer_path = entry_dir / "current.json"

        if not pointer_path.is_file():
            return None

        pointer = json.loads(
            pointer_path.read_text(encoding="utf-8")
        )

        generation_id = pointer.get("generation")

        if (
            not isinstance(generation_id, str)
            or not re.fullmatch(r"[0-9a-f]{32}", generation_id)
        ):
            raise ValueError("Invalid storage generation pointer.")

        generation_dir = entry_dir / "generations" / generation_id

        metadata_path = generation_dir / "metadata.json"
        content_path = generation_dir / "content.md"

        if not metadata_path.is_file() or not content_path.is_file():
            raise RuntimeError("Storage generation is incomplete.")

        metadata = json.loads(
            metadata_path.read_text(encoding="utf-8")
        )
        content = content_path.read_text(encoding="utf-8")

        memory = self._deserialize(metadata, content)

        if memory.id != memory_id or memory.scope != scope:
            raise RuntimeError("Stored memory identity mismatch.")

        if memory.project_id != project_id:
            raise RuntimeError("Stored project identity mismatch.")

        return memory

    def update_memory(
        self,
        memory: MemoryEntry,
        expected_updated_at: datetime,
    ) -> None:
        entry_dir = self._get_entry_dir(
            memory.id,
            memory.scope,
            memory.project_id,
        )

        with self._memory_lock(
            memory.id,
            memory.scope,
            memory.project_id,
        ):
            current = self.read_memory(
                memory.id,
                memory.scope,
                memory.project_id,
            )

            if current is None:
                raise FileNotFoundError(
                    f"Memory not found: {memory.id}"
                )

            if current.updated_at != expected_updated_at:
                raise RuntimeError(
                    "Memory was modified by another operation."
                )

            memory.updated_at = datetime.now(timezone.utc)
            self._write_entry(entry_dir, memory)

    def delete_memory(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None = None,
    ) -> None:
        entry_dir = self._get_entry_dir(
            memory_id,
            scope,
            project_id,
        )

        with self._memory_lock(
            memory_id,
            scope,
            project_id,
        ):
            if not entry_dir.exists():
                raise FileNotFoundError(
                    f"Memory not found: {memory_id}"
                )

            shutil.rmtree(entry_dir)

    def restore_generation(
        self,
        memory_id: str,
        scope: MemoryScope,
        generation_id: str,
        project_id: str | None = None,
    ) -> None:
        entry_dir = self._get_entry_dir(
            memory_id,
            scope,
            project_id,
        )

        with self._memory_lock(
            memory_id,
            scope,
            project_id,
        ):
            recovery = StorageRecovery(self.root)

            recovery.restore_generation(
                entry_dir=entry_dir,
                generation_id=generation_id,
                expected_scope=scope.value,
                expected_project_id=project_id,
            )

    def list_memories(
        self,
        scope: MemoryScope | None = None,
        project_id: str | None = None,
    ) -> list[MemoryEntry]:
        entries = []

        if scope == MemoryScope.GLOBAL:
            if project_id is not None:
                raise ValueError(
                    "Global memory cannot have a project_id."
                )
            search_dirs = [self.global_dir]

        elif scope == MemoryScope.PROJECT:
            if project_id is not None:
                self._validate_id(project_id, "project_id")
                search_dirs = [self.projects_dir / project_id]
            else:
                search_dirs = list(self.projects_dir.iterdir())

        elif scope is None:
            if project_id is not None:
                raise ValueError(
                    "project_id requires PROJECT scope."
                )
            search_dirs = [
                self.global_dir,
                *self.projects_dir.iterdir(),
            ]

        else:
            raise ValueError("Unsupported memory scope.")

        for directory in search_dirs:
            if not directory.is_dir():
                continue

            if scope == MemoryScope.GLOBAL:
                for entry_dir in directory.iterdir():
                    if not entry_dir.is_dir():
                        continue

                    memory = self.read_memory(
                        entry_dir.name,
                        MemoryScope.GLOBAL,
                    )
                    if memory is not None:
                        entries.append(memory)

            else:
                for entry_dir in directory.iterdir():
                    if not entry_dir.is_dir():
                        continue

                    memory = self.read_memory(
                        entry_dir.name,
                        MemoryScope.PROJECT,
                        directory.name,
                    )
                    if memory is not None:
                        entries.append(memory)

        return entries

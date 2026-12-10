import re
import json
from datetime import datetime, timezone
from pathlib import Path
import os
from uuid import uuid4
from ..models import MemoryEntry, MemoryScope, MemoryRelationship
from .base import StorageProvider


class LocalStorage(StorageProvider):
    """Local filesystem storage provider for PMM."""

    @staticmethod
    def _validate_id(value: str, field_name: str) -> None:
        """
        Validate an ID before using it as a directory name.
        Only ASCII letters, numbers, underscores and hyphens are allowed.
        """
        if not isinstance(value, str):
            raise ValueError(f"{field_name} must be a string.")

        if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value):
            raise ValueError(f"Invalid {field_name}: {value!r}")

    def __init__(self, root: str | Path):
        self.root = Path(root).expanduser().resolve()
        self.global_dir = self.root / "global"
        self.projects_dir = self.root / "projects"

        self.global_dir.mkdir(parents=True, exist_ok=True)
        self.projects_dir.mkdir(parents=True, exist_ok=True)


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
            entry_dir = base_dir / memory_id

        elif scope == MemoryScope.PROJECT:
            if project_id is None:
                raise ValueError(
                    "Project memory requires a project_id."
                )

            self._validate_id(project_id, "project_id")

            base_dir = self.projects_dir / project_id
            entry_dir = base_dir / memory_id

        else:
            raise ValueError("Unsupported memory scope.")

        # Additional protection against directory traversal.
        resolved_base = base_dir.resolve()
        resolved_entry = entry_dir.resolve()

        if not resolved_entry.is_relative_to(resolved_base):
            raise ValueError("Storage path escapes its allowed directory.")

        return resolved_entry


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

    def _deserialize(self, metadata: dict, content: str) -> MemoryEntry:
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


    def _write_entry(self, entry_dir: Path, memory: MemoryEntry) -> None:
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

            # Write metadata.
            with metadata_path.open("w", encoding="utf-8") as file:
                json.dump(
                    self._serialize(memory),
                    file,
                    ensure_ascii=False,
                    indent=4,
                )
                file.flush()
                os.fsync(file.fileno())

            # Write content.
            with content_path.open("w", encoding="utf-8") as file:
                file.write(memory.content)
                file.flush()
                os.fsync(file.fileno())

            # Publish the complete generation.
            os.replace(staging_dir, generation_dir)

            # Prepare the new pointer.
            with pointer_temp.open("w", encoding="utf-8") as file:
                json.dump(
                    {"generation": generation_id},
                    file,
                )
                file.flush()
                os.fsync(file.fileno())

            # Atomically switch to the new generation.
            os.replace(pointer_temp, pointer_path)

        finally:
            import shutil

            if staging_dir.exists():
                shutil.rmtree(staging_dir)

            if pointer_temp.exists():
                pointer_temp.unlink()


    def create_memory(self, memory: MemoryEntry) -> None:
        entry_dir = self._get_entry_dir(
            memory.id, memory.scope, memory.project_id
        )

        if entry_dir.exists():
            raise FileExistsError(f"Memory already exists: {memory.id}")

        self._write_entry(entry_dir, memory)


    def read_memory(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None = None,
    ) -> MemoryEntry | None:

        entry_dir = self._get_entry_dir(
            memory_id, scope, project_id
        )

        pointer_path = entry_dir / "current.json"

        if not pointer_path.is_file():
            return None

        pointer = json.loads(
            pointer_path.read_text(encoding="utf-8")
        )

        generation_id = pointer.get("generation")

        if not isinstance(generation_id, str) or not re.fullmatch(
            r"[0-9a-f]{32}", generation_id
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

        return self._deserialize(metadata, content)


    def update_memory(
        self,
        memory: MemoryEntry,
        expected_updated_at: datetime,
    ) -> None:
        entry_dir = self._get_entry_dir(
            memory.id, memory.scope, memory.project_id
        )

        current = self.read_memory(
            memory.id, memory.scope, memory.project_id
        )

        if current is None:
            raise FileNotFoundError(f"Memory not found: {memory.id}")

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
        entry_dir = self._get_entry_dir(memory_id, scope, project_id)

        if not entry_dir.exists():
            raise FileNotFoundError(f"Memory not found: {memory_id}")

        import shutil
        shutil.rmtree(entry_dir)

    def list_memories(
        self,
        scope: MemoryScope | None = None,
        project_id: str | None = None,
    ) -> list[MemoryEntry]:
        entries = []

        if scope == MemoryScope.GLOBAL:
            search_dirs = [self.global_dir]
        elif scope == MemoryScope.PROJECT:
            if project_id:
                search_dirs = [self.projects_dir / project_id]
            else:
                search_dirs = list(self.projects_dir.iterdir())
        elif scope is None:
            search_dirs = [
                self.global_dir,
                *self.projects_dir.iterdir(),
            ]
        else:
            raise ValueError("Unsupported memory scope.")

        for directory in search_dirs:
            if not directory.is_dir():
                continue

            for entry_dir in directory.iterdir():
                if not entry_dir.is_dir():
                    continue

                if scope == MemoryScope.GLOBAL:
                    memory = self.read_memory(
                        entry_dir.name, MemoryScope.GLOBAL
                    )
                else:
                    memory = self.read_memory(
                        entry_dir.name,
                        MemoryScope.PROJECT,
                        directory.name,
                    )

                if memory is not None:
                    entries.append(memory)

        return entries


from copy import deepcopy

from storage_data.models import MemoryEntry, MemoryScope
from storage_operations.storage_base import StorageProvider
from storage_operations.versioning_engine import VersioningEngine


class VersionedStorage:
    """
    Coordinates memory storage and version history.

    Content is versioned. Metadata-only changes do not
    create a new content version.
    """

    def __init__(
        self,
        storage: StorageProvider,
        versioning: VersioningEngine
    ):
        self.storage = storage
        self.versioning = versioning

    def create_memory(self, memory: MemoryEntry) -> None:
        self.storage.create_memory(memory)

        try:
            self.versioning.create_initial_version(
                memory.id,
                memory.content
            )
        except Exception:
            try:
                self.storage.delete_memory(
                    memory.id,
                    memory.scope,
                    memory.project_id
                )
            except Exception as rollback_error:
                raise RuntimeError(
                    "Version creation failed and memory cleanup "
                    "also failed."
                ) from rollback_error

            raise

    def read_memory(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None = None
    ) -> MemoryEntry | None:
        return self.storage.read_memory(
            memory_id,
            scope,
            project_id
        )

    from datetime import datetime

    def update_memory(
        self,
        memory: MemoryEntry,
        expected_updated_at: datetime
    ) -> None:
        previous = self.storage.read_memory(
            memory.id,
            memory.scope,
            memory.project_id
        )

        if previous is None:
            raise FileNotFoundError("Memory does not exist.")

        content_changed = previous.content != memory.content

        self.storage.update_memory(
            memory,
            expected_updated_at
        )

        if not content_changed:
            return

        updated = self.storage.read_memory(
            memory.id,
            memory.scope,
            memory.project_id
        )

        if updated is None:
            raise RuntimeError(
                "Memory disappeared after update."
            )

        try:
            self.versioning.create_version(
                memory.id,
                updated.content
            )
        except Exception as version_error:
            try:
                rollback_entry = deepcopy(previous)

                self.storage.update_memory(
                    rollback_entry,
                    updated.updated_at
                )
            except Exception as rollback_error:
                raise RuntimeError(
                    "Version creation failed and storage "
                    "rollback also failed."
                ) from rollback_error

            raise version_error

    def restore_version(
        self,
        memory_id: str,
        scope: MemoryScope,
        target_version_id: str,
        project_id: str | None = None
    ):
        current = self.storage.read_memory(
            memory_id,
            scope,
            project_id
        )

        if current is None:
            raise FileNotFoundError("Memory does not exist.")

        restored_content = self.versioning.reconstruct(
            memory_id,
            target_version_id
        )

        if current.content == restored_content:
            raise ValueError("Memory already has target content.")

        previous = deepcopy(current)
        current.content = restored_content

        self.storage.update_memory(
            current,
            previous.updated_at
        )

        try:
            return self.versioning.restore_version(
                memory_id,
                target_version_id
            )
        except Exception as version_error:
            try:
                updated = self.storage.read_memory(
                    memory_id,
                    scope,
                    project_id
                )

                self.storage.update_memory(
                    previous,
                    updated.updated_at
                )
            except Exception as rollback_error:
                raise RuntimeError(
                    "Restore failed and storage rollback "
                    "also failed."
                ) from rollback_error

            raise version_error

    def list_versions(self, memory_id: str):
        return self.versioning.list_versions(memory_id)

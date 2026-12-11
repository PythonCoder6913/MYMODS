from abc import ABC, abstractmethod
from datetime import datetime
from anyio import Path
from storage_data.models import MemoryEntry, MemoryScope


class StorageProvider(ABC):
    """
    Abstract interface for all PMM storage providers.
    """
    @abstractmethod
    def restore_generation(
        self,
        memory_id: str,
        scope: MemoryScope,
        generation_id: str,
        project_id: str | None = None
    ) -> None:
        """
        Restore a memory to a previous generation.
        """
        raise NotImplementedError
    
    @abstractmethod
    def create_memory(self, memory: MemoryEntry) -> None:
        """Create a new memory entry."""
        raise NotImplementedError

    @abstractmethod
    def read_memory(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None = None,
    ) -> MemoryEntry | None:
        """Read a memory entry by its ID and scope."""
        raise NotImplementedError

    @abstractmethod
    def update_memory(
        self,
        memory: MemoryEntry,
        expected_updated_at: datetime,
    ) -> None:
        """
        Update an existing memory entry.

        expected_updated_at is used to detect concurrent modifications.
        """
        raise NotImplementedError

    @abstractmethod
    def delete_memory(
        self,
        memory_id: str,
        scope: MemoryScope,
        project_id: str | None = None,
    ) -> None:
        """Delete a memory entry."""
        raise NotImplementedError

    @abstractmethod
    def list_memories(
        self,
        scope: MemoryScope | None = None,
        project_id: str | None = None,
    ) -> list[MemoryEntry]:
        """List memory entries matching the given filters."""
        raise NotImplementedError

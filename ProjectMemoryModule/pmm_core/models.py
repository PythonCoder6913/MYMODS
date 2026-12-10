
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Any
from uuid import uuid4


class MemoryScope(Enum):
    GLOBAL = "global"
    PROJECT = "project"


@dataclass
class MemoryRelationship:
    target_id: str
    relation_type: str


@dataclass
class MemoryEntry:
    content: str
    scope: MemoryScope

    id: str = field(default_factory=lambda: str(uuid4()))
    project_id: str | None = None

    metadata: dict[str, Any] = field(default_factory=dict)
    relationships: list[MemoryRelationship] = field(
        default_factory=list
    )

    created_at: datetime = field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
    updated_at: datetime = field(
        default_factory=lambda: datetime.now(timezone.utc)
    )

    def __post_init__(self):
        if not self.content.strip():
            raise ValueError("Memory content cannot be empty.")

        if self.scope == MemoryScope.PROJECT and not self.project_id:
            raise ValueError(
                "Project Memory requires a project_id."
            )

        if self.scope == MemoryScope.GLOBAL and self.project_id:
            raise ValueError(
                "Global Memory cannot have a project_id."
            )

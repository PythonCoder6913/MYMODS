
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4
import re


ChangeType = Literal["snapshot", "delta"]


@dataclass
class DeltaOperation:
    start: int
    delete_count: int
    insert_lines: list[str] = field(default_factory=list)

    def __post_init__(self):
        if (
            not isinstance(self.start, int)
            or isinstance(self.start, bool)
            or self.start < 0
        ):
            raise ValueError("Invalid delta start position.")

        if (
            not isinstance(self.delete_count, int)
            or isinstance(self.delete_count, bool)
            or self.delete_count < 0
        ):
            raise ValueError("Invalid delete count.")

        if not isinstance(self.insert_lines, list):
            raise TypeError("Insert lines must be a list.")

        if not all(
            isinstance(line, str)
            for line in self.insert_lines
        ):
            raise TypeError("All inserted lines must be strings.")


@dataclass
class MemoryDelta:
    base_hash: str
    result_hash: str
    operations: list[DeltaOperation] = field(default_factory=list)

    def __post_init__(self):
        hash_pattern = re.compile(r"^[0-9a-f]{64}$")

        if not isinstance(self.base_hash, str) or not hash_pattern.fullmatch(self.base_hash):
            raise ValueError("Invalid base hash.")

        if not isinstance(self.result_hash, str) or not hash_pattern.fullmatch(self.result_hash):
            raise ValueError("Invalid result hash.")

        if not isinstance(self.operations, list):
            raise TypeError("Operations must be a list.")

        if not all(
            isinstance(operation, DeltaOperation)
            for operation in self.operations
        ):
            raise TypeError("Invalid delta operation.")


@dataclass
class VersionRecord:
    memory_id: str
    version_number: int
    content_hash: str
    change_type: ChangeType

    id: str = field(default_factory=lambda: str(uuid4()))
    parent_version_id: str | None = None
    restored_from: str | None = None
    transaction_id: str | None = None

    created_at: datetime = field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
    snapshot_content: str | None = None
    delta: MemoryDelta | None = None

    def __post_init__(self):
        if not isinstance(self.memory_id, str) or not self.memory_id.strip():
            raise ValueError("Memory ID cannot be empty.")

        if (
            not isinstance(self.version_number, int)
            or isinstance(self.version_number, bool)
            or self.version_number < 1
        ):
            raise ValueError("Version number must be positive.")

        if self.change_type not in ("snapshot", "delta"):
            raise ValueError("Invalid change type.")

        if not isinstance(self.content_hash, str):
            raise TypeError("Content hash must be a string.")

        if not re.fullmatch(r"[0-9a-f]{64}", self.content_hash):
            raise ValueError("Invalid content hash.")

        if not isinstance(self.id, str) or not self.id.strip():
            raise ValueError("Version ID cannot be empty.")

        if self.parent_version_id is not None:
            if not isinstance(self.parent_version_id, str) or not self.parent_version_id.strip():
                raise ValueError("Invalid parent version ID.")

        if self.restored_from is not None:
            if not isinstance(self.restored_from, str) or not self.restored_from.strip():
                raise ValueError("Invalid restored version ID.")

        if self.transaction_id is not None:
            if (
                not isinstance(self.transaction_id, str)
                or not self.transaction_id.strip()
            ):
                raise ValueError("Transaction ID cannot be empty.")

        if (
            not isinstance(self.created_at, datetime)
            or self.created_at.tzinfo is None
            or self.created_at.utcoffset() is None
        ):
            raise ValueError("Created_at must be timezone-aware.")

        if self.change_type == "snapshot":
            if (
                not isinstance(self.snapshot_content, str)
                or self.delta is not None
            ):
                raise ValueError("Invalid snapshot data.")

        if self.change_type == "delta":
            if (
                not isinstance(self.delta, MemoryDelta)
                or self.snapshot_content is not None
            ):
                raise ValueError("Invalid delta data.")

            if not self.parent_version_id:
                raise ValueError("Delta requires a parent version.")


import hashlib
from difflib import SequenceMatcher

from storage_data.version_models import (
    DeltaOperation,
    MemoryDelta,
    VersionRecord,
)
from storage_data.version_repository import VersionRepository


class VersioningEngine:

    def __init__(
        self,
        repository: VersionRepository,
        snapshot_interval: int = 20
    ):
        if (
            not isinstance(snapshot_interval, int)
            or isinstance(snapshot_interval, bool)
            or snapshot_interval < 1
        ):
            raise ValueError("Snapshot interval must be positive.")

        self.repository = repository
        self.snapshot_interval = snapshot_interval

    def _repair_latest_pointer(
        self,
        memory_id: str,
        version: VersionRecord,
    ) -> None:
        latest_id = self.repository.get_latest_version_id(memory_id)

        # Pointer is already correct.
        if latest_id == version.id:
            return

        # Initial version: repair only if no pointer exists.
        if version.parent_version_id is None:
            if latest_id is None:
                self.repository.set_latest_version_id(
                    memory_id,
                    version.id,
                )
            return

        # Repair only when the pointer still references this
        # version's parent.
        if latest_id == version.parent_version_id:
            self.repository.set_latest_version_id(
                memory_id,
                version.id,
            )

    @staticmethod
    def _hash(content: str) -> str:
        return hashlib.sha256(
            content.encode("utf-8")
        ).hexdigest()

    @staticmethod
    def _split_lines(content: str) -> list[str]:
        return content.splitlines(keepends=True)

    def _create_delta(
        self,
        old_content: str,
        new_content: str
    ) -> MemoryDelta:

        old_lines = self._split_lines(old_content)
        new_lines = self._split_lines(new_content)

        matcher = SequenceMatcher(
            a=old_lines,
            b=new_lines,
            autojunk=False
        )

        operations = []

        for tag, i1, i2, j1, j2 in matcher.get_opcodes():
            if tag == "equal":
                continue

            operations.append(
                DeltaOperation(
                    start=i1,
                    delete_count=i2 - i1,
                    insert_lines=new_lines[j1:j2]
                )
            )

        return MemoryDelta(
            base_hash=self._hash(old_content),
            result_hash=self._hash(new_content),
            operations=operations
        )

    def _apply_delta(
        self,
        base_content: str,
        delta: MemoryDelta
    ) -> str:

        if self._hash(base_content) != delta.base_hash:
            raise ValueError("Delta base hash mismatch.")

        lines = self._split_lines(base_content)

        operations = sorted(
            delta.operations,
            key=lambda operation: operation.start,
            reverse=True
        )

        previous_start = len(lines) + 1

        for operation in operations:
            start = operation.start
            delete_count = operation.delete_count

            if (
                not isinstance(start, int)
                or isinstance(start, bool)
                or not isinstance(delete_count, int)
                or isinstance(delete_count, bool)
                or start < 0
                or delete_count < 0
            ):
                raise ValueError("Invalid delta operation.")

            end = start + delete_count

            if end > len(lines):
                raise ValueError("Invalid delta operation range.")

            if end > previous_start:
                raise ValueError("Overlapping delta operations.")

            if not isinstance(operation.insert_lines, list):
                raise ValueError("Invalid delta insertion data.")

            if not all(
                isinstance(line, str)
                for line in operation.insert_lines
            ):
                raise ValueError("Delta lines must be strings.")

            lines[start:end] = operation.insert_lines
            previous_start = start

        result = "".join(lines)

        if self._hash(result) != delta.result_hash:
            raise ValueError("Delta result hash mismatch.")

        return result

    def _find_transaction_version(
        self,
        memory_id: str,
        transaction_id: str | None,
    ) -> VersionRecord | None:

        if transaction_id is None:
            return None

        if not isinstance(transaction_id, str) or not transaction_id.strip():
            raise ValueError("Transaction ID cannot be empty.")

        matches = [
            version
            for version in self.repository.list_versions(memory_id)
            if version.transaction_id == transaction_id
        ]

        if len(matches) > 1:
            raise ValueError(
                "Duplicate transaction IDs found in version history."
            )

        return matches[0] if matches else None

    def _get_snapshot_depth(
        self,
        versions: list[VersionRecord]
    ) -> int:

        depth = 0

        for version in reversed(versions):
            if version.change_type == "snapshot":
                break

            depth += 1

        return depth
    
    def create_initial_version(
        self,
        memory_id: str,
        content: str,
        transaction_id: str | None = None,
    ) -> VersionRecord:

        with self.repository.memory_lock(memory_id):
            return self._create_initial_version_unlocked(
                memory_id,
                content,
                transaction_id,
            )
    
    def _create_initial_version_unlocked(
        self,
        memory_id: str,
        content: str,
        transaction_id: str | None = None,
    ) -> VersionRecord:

        if not isinstance(content, str):
            raise TypeError("Content must be a string.")

        existing = self._find_transaction_version(
            memory_id,
            transaction_id,
        )

        if existing is not None:
            if existing.version_number != 1:
                raise ValueError(
                    "Transaction ID was already used "
                    "for a different operation."
                )

            if existing.content_hash != self._hash(content):
                raise ValueError(
                    "Transaction ID was already used "
                    "for different content."
                )
            
            self._repair_latest_pointer(memory_id, existing)

            return existing

        if self.repository.get_latest_version_id(memory_id):
            raise ValueError("Memory already has versions.")

        if self.repository.list_versions(memory_id):
            raise ValueError("Memory already has version history.")

        version = VersionRecord(
            memory_id=memory_id,
            version_number=1,
            content_hash=self._hash(content),
            change_type="snapshot",
            snapshot_content=content,
            transaction_id=transaction_id,
        )

        self.repository.save_version(version)
        self.repository.set_latest_version_id(
            memory_id,
            version.id
        )

        return version

    def reconstruct(
        self,
        memory_id: str,
        version_id: str
    ) -> str:

        version = self.repository.get_version(
            memory_id,
            version_id
        )

        if version is None:
            raise ValueError("Version does not exist.")

        chain = []
        visited = set()
        current = version

        while current.change_type != "snapshot":
            if current.id in visited:
                raise ValueError("Version history contains a cycle.")

            visited.add(current.id)
            chain.append(current)

            if current.parent_version_id is None:
                raise ValueError("Delta version has no parent.")

            current = self.repository.get_version(
                memory_id,
                current.parent_version_id
            )

            if current is None:
                raise ValueError("Parent version is missing.")

        if current.id in visited:
            raise ValueError("Version history contains a cycle.")

        content = current.snapshot_content

        if content is None:
            raise ValueError("Snapshot content is missing.")

        if self._hash(content) != current.content_hash:
            raise ValueError("Snapshot hash mismatch.")

        for delta_version in reversed(chain):
            if delta_version.delta is None:
                raise ValueError("Delta data is missing.")

            content = self._apply_delta(
                content,
                delta_version.delta
            )

            if self._hash(content) != delta_version.content_hash:
                raise ValueError("Version content hash mismatch.")

        return content

    def create_version(
        self,
        memory_id: str,
        new_content: str,
        transaction_id: str | None = None,
    ) -> VersionRecord:

        with self.repository.memory_lock(memory_id):
            return self._create_version_unlocked(
                memory_id,
                new_content,
                transaction_id,
            )

    def _create_version_unlocked(
        self,
        memory_id: str,
        new_content: str,
        transaction_id: str | None = None,
    ) -> VersionRecord:

        if not isinstance(new_content, str):
            raise TypeError("Content must be a string.")

        existing = self._find_transaction_version(
            memory_id,
            transaction_id,
        )

        if existing is not None:
            if existing.content_hash != self._hash(new_content):
                raise ValueError(
                    "Transaction ID was already used "
                    "for different content."
                )
            
            self._repair_latest_pointer(memory_id, existing)

            return existing

        latest_id = self.repository.get_latest_version_id(memory_id)

        if latest_id is None:
            raise ValueError("Memory has no initial version.")

        latest = self.repository.get_version(
            memory_id,
            latest_id
        )

        if latest is None:
            raise ValueError("Latest version is missing.")

        versions = self.repository.list_versions(memory_id)

        if not versions:
            raise ValueError("Version history is empty.")

        version_number = max(
            version.version_number for version in versions
        ) + 1

        old_content = self.reconstruct(memory_id, latest.id)

        if old_content == new_content:
            raise ValueError("Content has not changed.")

        snapshot_depth = self._get_snapshot_depth(versions)

        # Create a new snapshot after snapshot_interval deltas.
        if snapshot_depth >= self.snapshot_interval - 1:
            version = VersionRecord(
                memory_id=memory_id,
                version_number=version_number,
                parent_version_id=latest.id,
                content_hash=self._hash(new_content),
                change_type="snapshot",
                snapshot_content=new_content,
                transaction_id=transaction_id,
            )
        else:
            delta = self._create_delta(
                old_content,
                new_content
            )

            version = VersionRecord(
                memory_id=memory_id,
                version_number=version_number,
                parent_version_id=latest.id,
                content_hash=self._hash(new_content),
                change_type="delta",
                delta=delta,
                transaction_id=transaction_id,
            )

        self.repository.save_version(version)
        self.repository.set_latest_version_id(
            memory_id,
            version.id
        )

        return version

    def restore_version(
        self,
        memory_id: str,
        target_version_id: str,
        transaction_id: str | None = None,
    ) -> VersionRecord:

        with self.repository.memory_lock(memory_id):
            return self._restore_version_unlocked(
                memory_id,
                target_version_id,
                transaction_id,
            )

    def _restore_version_unlocked(
        self,
        memory_id: str,
        target_version_id: str,
        transaction_id: str | None = None
    ) -> VersionRecord:

        existing = self._find_transaction_version(
            memory_id,
            transaction_id,
        )

        if existing is not None:
            if existing.restored_from != target_version_id:
                raise ValueError(
                    "Transaction ID was already used "
                    "for a different restore operation."
                )

            self._repair_latest_pointer(memory_id, existing)

            return existing

        target = self.repository.get_version(
            memory_id,
            target_version_id
        )

        if target is None:
            raise ValueError("Target version does not exist.")

        restored_content = self.reconstruct(
            memory_id,
            target_version_id
        )

        latest_id = self.repository.get_latest_version_id(memory_id)

        if latest_id is None:
            raise ValueError("Memory has no version history.")

        latest = self.repository.get_version(
            memory_id,
            latest_id
        )

        if latest is None:
            raise ValueError("Latest version is missing.")

        versions = self.repository.list_versions(memory_id)

        if not versions:
            raise ValueError("Version history is empty.")

        version_number = max(
            version.version_number for version in versions
        ) + 1

        current_content = self.reconstruct(memory_id, latest.id)

        if current_content == restored_content:
            raise ValueError("Memory already has the target content.")

        return self._create_restored_version(
            memory_id=memory_id,
            version_number=version_number,
            parent_version_id=latest.id,
            target_version_id=target_version_id,
            old_content=current_content,
            restored_content=restored_content,
            versions=versions,
            transaction_id=transaction_id,
        )

    def _create_restored_version(
        self,
        memory_id: str,
        version_number: int,
        parent_version_id: str,
        target_version_id: str,
        old_content: str,
        restored_content: str,
        versions: list[VersionRecord],
        transaction_id: str | None = None,
    ) -> VersionRecord:

        snapshot_depth = self._get_snapshot_depth(versions)

        if snapshot_depth >= self.snapshot_interval - 1:
            version = VersionRecord(
                memory_id=memory_id,
                version_number=version_number,
                parent_version_id=parent_version_id,
                restored_from=target_version_id,
                content_hash=self._hash(restored_content),
                change_type="snapshot",
                snapshot_content=restored_content,
                transaction_id=transaction_id,
            )
        else:
            delta = self._create_delta(
                old_content,
                restored_content
            )

            version = VersionRecord(
                memory_id=memory_id,
                version_number=version_number,
                parent_version_id=parent_version_id,
                restored_from=target_version_id,
                content_hash=self._hash(restored_content),
                change_type="delta",
                delta=delta,
                transaction_id=transaction_id,
            )

        self.repository.save_version(version)
        self.repository.set_latest_version_id(
            memory_id,
            version.id
        )

        return version

    def list_versions(
        self,
        memory_id: str
    ) -> list[VersionRecord]:

        return self.repository.list_versions(memory_id)

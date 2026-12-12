
import json
import tempfile
import unittest

from pathlib import Path

from storage_data.models import MemoryEntry, MemoryScope
from storage_operations.local_storage import LocalStorage
from storage_operations.storage_recovery import StorageRecovery


class TestStorageRecovery(unittest.TestCase):

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)

        self.storage = LocalStorage(self.root)
        self.recovery = StorageRecovery(self.root)

        self.memory = MemoryEntry(
            content="Recovery test",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(self.memory)

        self.entry_dir = (
            self.storage.global_dir / self.memory.id
        )

    def test_restore_generation(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            storage = LocalStorage(temp_dir)
            recovery = StorageRecovery(temp_dir)

            memory = MemoryEntry(
                content="Original content",
                scope=MemoryScope.GLOBAL
            )

            storage.create_memory(memory)

            entry_dir = storage._get_entry_dir(
                memory.id,
                MemoryScope.GLOBAL
            )

            first_generation = json.loads(
                (entry_dir / "current.json").read_text(
                    encoding="utf-8"
                )
            )["generation"]

            current_memory = storage.read_memory(
                memory.id,
                MemoryScope.GLOBAL
            )

            current_memory.content = "Updated content"

            storage.update_memory(
                current_memory,
                expected_updated_at=current_memory.updated_at
            )

            recovery.restore_generation(
                entry_dir,
                first_generation
            )

            restored = storage.read_memory(
                memory.id,
                MemoryScope.GLOBAL
            )

            self.assertEqual(restored.content, "Original content")

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_healthy_entry(self):
        result = self.recovery.inspect_entry(self.entry_dir)

        self.assertEqual(result["status"], "healthy")
        self.assertEqual(len(result["valid_generations"]), 1)

    def test_missing_pointer(self):
        (self.entry_dir / "current.json").unlink()

        result = self.recovery.inspect_entry(self.entry_dir)

        self.assertEqual(result["status"], "recoverable")
        self.assertEqual(len(result["valid_generations"]), 1)

    def test_invalid_pointer_target(self):
        pointer_path = self.entry_dir / "current.json"

        pointer_path.write_text(
            json.dumps({"generation": "0" * 32}),
            encoding="utf-8",
        )

        result = self.recovery.inspect_entry(self.entry_dir)

        self.assertEqual(result["status"], "recoverable")

    def test_no_valid_generations(self):
        generations_dir = self.entry_dir / "generations"

        for generation in generations_dir.iterdir():
            if generation.is_dir():
                import shutil
                shutil.rmtree(generation)

        result = self.recovery.inspect_entry(self.entry_dir)

        self.assertEqual(result["status"], "corrupted")


if __name__ == "__main__":
    unittest.main()

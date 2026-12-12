import tempfile
import unittest
from pathlib import Path

from storage_data.models import MemoryEntry, MemoryScope
from storage_operations.local_storage import LocalStorage


class TestLocalStorage(unittest.TestCase):

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.storage = LocalStorage(self.temp_dir.name)

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_create_and_read_global_memory(self):
        memory = MemoryEntry(
            content="Hello PMM!",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(memory)

        result = self.storage.read_memory(
            memory.id,
            MemoryScope.GLOBAL,
        )

        self.assertIsNotNone(result)
        self.assertEqual(result.content, "Hello PMM!")
        self.assertEqual(result.id, memory.id)

    def test_create_project_memory(self):
        memory = MemoryEntry(
            content="Project note",
            scope=MemoryScope.PROJECT,
            project_id="project-001",
        )

        self.storage.create_memory(memory)

        result = self.storage.read_memory(
            memory.id,
            MemoryScope.PROJECT,
            "project-001",
        )

        self.assertIsNotNone(result)
        self.assertEqual(result.content, "Project note")

    def test_duplicate_creation_is_rejected(self):
        memory = MemoryEntry(
            content="Original",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(memory)

        with self.assertRaises(FileExistsError):
            self.storage.create_memory(memory)

    def test_update_memory(self):
        memory = MemoryEntry(
            content="Original content",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(memory)
        original_timestamp = memory.updated_at

        memory.content = "Updated content"

        self.storage.update_memory(
            memory,
            expected_updated_at=original_timestamp,
        )

        result = self.storage.read_memory(
            memory.id,
            MemoryScope.GLOBAL,
        )

        self.assertEqual(result.content, "Updated content")
        self.assertGreaterEqual(
            result.updated_at,
            original_timestamp,
        )

    def test_concurrent_modification_is_detected(self):
        memory = MemoryEntry(
            content="Original",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(memory)

        memory.content = "New content"

        with self.assertRaises(RuntimeError):
            self.storage.update_memory(
                memory,
                expected_updated_at=memory.updated_at.replace(
                    year=memory.updated_at.year - 1
                ),
            )

    def test_delete_memory(self):
        memory = MemoryEntry(
            content="Delete me",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(memory)

        self.storage.delete_memory(
            memory.id,
            MemoryScope.GLOBAL,
        )

        result = self.storage.read_memory(
            memory.id,
            MemoryScope.GLOBAL,
        )

        self.assertIsNone(result)

    def test_list_memories(self):
        first = MemoryEntry(
            content="First",
            scope=MemoryScope.GLOBAL,
        )

        second = MemoryEntry(
            content="Second",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(first)
        self.storage.create_memory(second)

        results = self.storage.list_memories(
            MemoryScope.GLOBAL
        )

        self.assertEqual(len(results), 2)


    def test_reject_path_traversal_memory_id(self):
        with self.assertRaises(ValueError):
            self.storage.read_memory(
                "../outside",
                MemoryScope.GLOBAL,
            )

    def test_reject_path_traversal_project_id(self):
        with self.assertRaises(ValueError):
            self.storage.read_memory(
                "memory-001",
                MemoryScope.PROJECT,
                "../../outside",
            )

    def test_reject_invalid_memory_id(self):
        with self.assertRaises(ValueError):
            self.storage.read_memory(
                "memory/001",
                MemoryScope.GLOBAL,
            )


    def test_storage_uses_generation_pointer(self):
        memory = MemoryEntry(
            content="Generation test",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(memory)

        entry_dir = (
            self.storage.global_dir / memory.id
        )

        self.assertTrue(
            (entry_dir / "current.json").is_file()
        )

        pointer = __import__("json").loads(
            (entry_dir / "current.json").read_text(
                encoding="utf-8"
            )
        )

        generation_dir = (
            entry_dir / "generations" / pointer["generation"]
        )

        self.assertTrue(
            (generation_dir / "metadata.json").is_file()
        )
        self.assertTrue(
            (generation_dir / "content.md").is_file()
        )

    def test_previous_generation_is_preserved_after_update(self):
        memory = MemoryEntry(
            content="Version one",
            scope=MemoryScope.GLOBAL,
        )

        self.storage.create_memory(memory)

        entry_dir = (
            self.storage.global_dir / memory.id
        )
        generations_dir = entry_dir / "generations"

        old_generations = set(
            path.name
            for path in generations_dir.iterdir()
            if path.is_dir()
        )

        original_timestamp = memory.updated_at
        memory.content = "Version two"

        self.storage.update_memory(
            memory,
            expected_updated_at=original_timestamp,
        )

        new_generations = set(
            path.name
            for path in generations_dir.iterdir()
            if path.is_dir()
        )

        self.assertTrue(old_generations.issubset(new_generations))
        self.assertGreater(len(new_generations), len(old_generations))


if __name__ == "__main__":
    unittest.main()

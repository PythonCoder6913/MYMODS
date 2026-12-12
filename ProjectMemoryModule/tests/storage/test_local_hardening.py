
import json
import multiprocessing
import tempfile
import unittest

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import storage_operations.local_storage as local_module
from storage_data.models import MemoryEntry, MemoryScope
from storage_operations.local_storage import LocalStorage


def make_memory(
    memory_id="test_memory",
    content="Hello PMM",
    scope=MemoryScope.GLOBAL,
    project_id=None,
):
    return MemoryEntry(
        id=memory_id,
        content=content,
        scope=scope,
        project_id=project_id,
    )


def concurrent_process_update(root, barrier, queue, content):
    """Worker used by the cross-process concurrency test."""
    try:
        storage = LocalStorage(root)

        current = storage.read_memory(
            "shared_memory",
            MemoryScope.GLOBAL,
        )

        barrier.wait(timeout=15)

        current.content = content

        storage.update_memory(
            current,
            current.updated_at,
        )

        queue.put(("success", content))

    except RuntimeError as error:
        queue.put(("conflict", str(error)))

    except Exception as error:
        queue.put(("error", repr(error)))


class TestLocalStorageHardening(unittest.TestCase):

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.storage = LocalStorage(self.root)

    def tearDown(self):
        self.temp_dir.cleanup()

    # ---------------------------------------------------------
    # Basic CRUD
    # ---------------------------------------------------------

    def test_create_and_read_memory(self):
        memory = make_memory()

        self.storage.create_memory(memory)

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertIsNotNone(result)
        self.assertEqual(result.content, memory.content)
        self.assertEqual(result.id, memory.id)

    def test_read_missing_memory_returns_none(self):
        result = self.storage.read_memory(
            "missing",
            MemoryScope.GLOBAL,
        )

        self.assertIsNone(result)

    def test_create_duplicate_memory_fails(self):
        memory = make_memory()

        self.storage.create_memory(memory)

        with self.assertRaises(FileExistsError):
            self.storage.create_memory(memory)

    def test_update_memory_changes_content(self):
        memory = make_memory()
        self.storage.create_memory(memory)

        previous_timestamp = memory.updated_at
        memory.content = "Updated content"

        self.storage.update_memory(
            memory,
            previous_timestamp,
        )

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertEqual(result.content, "Updated content")
        self.assertGreaterEqual(
            result.updated_at,
            previous_timestamp,
        )

    def test_update_preserves_metadata(self):
        memory = make_memory()
        memory.metadata = {"tag": "important"}

        self.storage.create_memory(memory)

        memory.metadata["tag"] = "updated"

        self.storage.update_memory(
            memory,
            memory.updated_at,
        )

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertEqual(
            result.metadata["tag"],
            "updated",
        )

    def test_delete_memory(self):
        memory = make_memory()
        self.storage.create_memory(memory)

        self.storage.delete_memory(
            memory.id,
            memory.scope,
        )

        self.assertIsNone(
            self.storage.read_memory(
                memory.id,
                memory.scope,
            )
        )

    def test_delete_missing_memory_fails(self):
        with self.assertRaises(FileNotFoundError):
            self.storage.delete_memory(
                "missing",
                MemoryScope.GLOBAL,
            )

    # ---------------------------------------------------------
    # Scope and project isolation
    # ---------------------------------------------------------

    def test_project_memory_round_trip(self):
        memory = make_memory(
            memory_id="project_memory",
            scope=MemoryScope.PROJECT,
            project_id="project_1",
        )

        self.storage.create_memory(memory)

        result = self.storage.read_memory(
            memory.id,
            MemoryScope.PROJECT,
            "project_1",
        )

        self.assertIsNotNone(result)
        self.assertEqual(result.project_id, "project_1")

    def test_same_memory_id_in_different_projects(self):
        first = make_memory(
            memory_id="shared",
            content="Project one",
            scope=MemoryScope.PROJECT,
            project_id="project_1",
        )

        second = make_memory(
            memory_id="shared",
            content="Project two",
            scope=MemoryScope.PROJECT,
            project_id="project_2",
        )

        self.storage.create_memory(first)
        self.storage.create_memory(second)

        result_one = self.storage.read_memory(
            "shared",
            MemoryScope.PROJECT,
            "project_1",
        )

        result_two = self.storage.read_memory(
            "shared",
            MemoryScope.PROJECT,
            "project_2",
        )

        self.assertEqual(result_one.content, "Project one")
        self.assertEqual(result_two.content, "Project two")

    def test_global_memory_rejects_project_id(self):
        with self.assertRaises(ValueError):
            self.storage.create_memory(
                make_memory(project_id="project_1")
            )

    def test_project_memory_requires_project_id(self):
        with self.assertRaises(ValueError):
            self.storage.create_memory(
                make_memory(
                    scope=MemoryScope.PROJECT,
                )
            )

    # ---------------------------------------------------------
    # Input validation and path safety
    # ---------------------------------------------------------

    def test_invalid_memory_ids_are_rejected(self):
        invalid_ids = [
            "../escape",
            "../../outside",
            "memory/name",
            "memory name",
            "",
            "a" * 129,
        ]

        for memory_id in invalid_ids:
            with self.subTest(memory_id=memory_id):
                with self.assertRaises(ValueError):
                    self.storage.read_memory(
                        memory_id,
                        MemoryScope.GLOBAL,
                    )

    def test_invalid_project_id_is_rejected(self):
        with self.assertRaises(ValueError):
            self.storage.read_memory(
                "memory",
                MemoryScope.PROJECT,
                "../outside",
            )

    def test_global_scope_rejects_project_id_on_read(self):
        with self.assertRaises(ValueError):
            self.storage.read_memory(
                "memory",
                MemoryScope.GLOBAL,
                "project_1",
            )

    def test_invalid_scope_is_rejected(self):
        with self.assertRaises(ValueError):
            self.storage.read_memory(
                "memory",
                "invalid_scope",
            )

    # ---------------------------------------------------------
    # Optimistic concurrency
    # ---------------------------------------------------------

    def test_stale_timestamp_rejects_update(self):
        memory = make_memory()
        self.storage.create_memory(memory)

        old_timestamp = memory.updated_at

        first = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        first.content = "First update"

        self.storage.update_memory(
            first,
            old_timestamp,
        )

        second = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        second.content = "Stale update"

        with self.assertRaises(RuntimeError):
            self.storage.update_memory(
                second,
                old_timestamp,
            )

        actual = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertEqual(actual.content, "First update")

    def test_missing_memory_update_fails(self):
        memory = make_memory()

        with self.assertRaises(FileNotFoundError):
            self.storage.update_memory(
                memory,
                memory.updated_at,
            )

    def test_successful_update_changes_timestamp(self):
        memory = make_memory()
        self.storage.create_memory(memory)

        old_timestamp = memory.updated_at
        memory.content = "Changed"

        self.storage.update_memory(
            memory,
            old_timestamp,
        )

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertNotEqual(
            result.updated_at,
            old_timestamp,
        )

        self.assertEqual(
            result.updated_at.tzinfo,
            timezone.utc,
        )

    # ---------------------------------------------------------
    # Atomic write and failure handling
    # ---------------------------------------------------------

    def test_failed_pointer_replace_preserves_old_content(self):
        memory = make_memory(content="Original")
        self.storage.create_memory(memory)

        memory.content = "New content"

        real_replace = local_module.os.replace
        call_count = 0

        def failing_replace(source, destination):
            nonlocal call_count
            call_count += 1

            # Allow generation publication.
            if call_count == 1:
                return real_replace(source, destination)

            # Fail while switching current.json.
            raise OSError("Simulated pointer failure")

        with patch.object(
            local_module.os,
            "replace",
            side_effect=failing_replace,
        ):
            with self.assertRaises(OSError):
                self.storage.update_memory(
                    memory,
                    memory.updated_at,
                )

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertEqual(result.content, "Original")

    def test_incomplete_generation_is_rejected(self):
        memory = make_memory()
        self.storage.create_memory(memory)

        entry_dir = self.storage._get_entry_dir(
            memory.id,
            memory.scope,
        )

        pointer = json.loads(
            (entry_dir / "current.json").read_text()
        )

        generation_dir = (
            entry_dir / "generations" / pointer["generation"]
        )

        (generation_dir / "content.md").unlink()

        with self.assertRaises(RuntimeError):
            self.storage.read_memory(
                memory.id,
                memory.scope,
            )

    def test_invalid_generation_pointer_is_rejected(self):
        memory = make_memory()
        self.storage.create_memory(memory)

        entry_dir = self.storage._get_entry_dir(
            memory.id,
            memory.scope,
        )

        (entry_dir / "current.json").write_text(
            json.dumps({"generation": "../../outside"})
        )

        with self.assertRaises(ValueError):
            self.storage.read_memory(
                memory.id,
                memory.scope,
            )

    # ---------------------------------------------------------
    # Generation recovery
    # ---------------------------------------------------------

    def test_restore_previous_generation(self):
        memory = make_memory(content="Version one")
        self.storage.create_memory(memory)

        entry_dir = self.storage._get_entry_dir(
            memory.id,
            memory.scope,
        )

        pointer = json.loads(
            (entry_dir / "current.json").read_text()
        )

        original_generation = pointer["generation"]

        memory.content = "Version two"

        self.storage.update_memory(
            memory,
            memory.updated_at,
        )

        self.storage.restore_generation(
            memory.id,
            memory.scope,
            original_generation,
        )

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertEqual(result.content, "Version one")

    def test_restore_invalid_generation_fails(self):
        memory = make_memory()
        self.storage.create_memory(memory)

        with self.assertRaises(Exception):
            self.storage.restore_generation(
                memory.id,
                memory.scope,
                "a" * 32,
            )

    # ---------------------------------------------------------
    # Listing
    # ---------------------------------------------------------

    def test_list_global_memories(self):
        self.storage.create_memory(make_memory("one"))
        self.storage.create_memory(make_memory("two"))

        result = self.storage.list_memories(
            MemoryScope.GLOBAL,
        )

        self.assertEqual(len(result), 2)

    def test_list_project_memories(self):
        first = make_memory(
            "one",
            scope=MemoryScope.PROJECT,
            project_id="project_1",
        )

        second = make_memory(
            "two",
            scope=MemoryScope.PROJECT,
            project_id="project_1",
        )

        self.storage.create_memory(first)
        self.storage.create_memory(second)

        result = self.storage.list_memories(
            MemoryScope.PROJECT,
            "project_1",
        )

        self.assertEqual(len(result), 2)

    def test_list_rejects_project_id_without_project_scope(self):
        with self.assertRaises(ValueError):
            self.storage.list_memories(
                None,
                "project_1",
            )

    # ---------------------------------------------------------
    # Thread concurrency
    # ---------------------------------------------------------

    def test_concurrent_updates_only_allow_one_writer(self):
        memory = make_memory()
        self.storage.create_memory(memory)

        def update(content):
            current = self.storage.read_memory(
                memory.id,
                memory.scope,
            )

            current.content = content

            try:
                self.storage.update_memory(
                    current,
                    current.updated_at,
                )
                return "success"

            except RuntimeError:
                return "conflict"

        # Both workers read the same version before updating.
        original = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        def update_with_same_timestamp(content):
            candidate = make_memory(content=content)
            candidate.id = original.id
            candidate.scope = original.scope
            candidate.updated_at = original.updated_at

            try:
                self.storage.update_memory(
                    candidate,
                    original.updated_at,
                )
                return "success"
            except RuntimeError:
                return "conflict"

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(
                executor.map(
                    update_with_same_timestamp,
                    ["Writer A", "Writer B"],
                )
            )

        self.assertEqual(results.count("success"), 1)
        self.assertEqual(results.count("conflict"), 1)

    # ---------------------------------------------------------
    # Cross-process concurrency
    # ---------------------------------------------------------

    def test_concurrent_process_updates_only_allow_one_writer(self):
        memory = make_memory(
            memory_id="shared_memory",
            content="Original",
        )
        self.storage.create_memory(memory)

        context = multiprocessing.get_context("spawn")
        barrier = context.Barrier(2)
        queue = context.Queue()

        processes = [
            context.Process(
                target=concurrent_process_update,
                args=(str(self.root), barrier, queue, "Writer A"),
            ),
            context.Process(
                target=concurrent_process_update,
                args=(str(self.root), barrier, queue, "Writer B"),
            ),
        ]

        for process in processes:
            process.start()

        for process in processes:
            process.join(timeout=30)

        for process in processes:
            if process.is_alive():
                process.terminate()
                process.join()
                self.fail("Worker process timed out.")

            self.assertEqual(process.exitcode, 0)

        results = [
            queue.get(timeout=5),
            queue.get(timeout=5),
        ]

        statuses = [result[0] for result in results]

        self.assertEqual(statuses.count("success"), 1)
        self.assertEqual(statuses.count("conflict"), 1)

        final_memory = self.storage.read_memory(
            "shared_memory",
            MemoryScope.GLOBAL,
        )

        self.assertIn(
            final_memory.content,
            ["Writer A", "Writer B"],
        )


if __name__ == "__main__":
    unittest.main()

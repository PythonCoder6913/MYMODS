
import tempfile
import threading
import unittest

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import storage_operations.local_storage as local_module
from storage_data.models import MemoryEntry, MemoryScope
from storage_operations.local_storage import LocalStorage


class TestLocalStorageFaultInjection(unittest.TestCase):

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.storage = LocalStorage(self.root)

    def tearDown(self):
        self.temp_dir.cleanup()

    def make_memory(self, memory_id="fault_test", content="Original"):
        return MemoryEntry(
            id=memory_id,
            content=content,
            scope=MemoryScope.GLOBAL,
        )

    # ---------------------------------------------------------
    # 1. Failed create and retry
    # ---------------------------------------------------------

    def test_failed_create_can_be_retried(self):
        memory = self.make_memory()

        real_replace = local_module.os.replace
        calls = 0

        def fail_pointer_replace(source, destination):
            nonlocal calls
            calls += 1

            if calls == 1:
                return real_replace(source, destination)

            raise OSError("Simulated pointer publication failure")

        with patch.object(
            local_module.os,
            "replace",
            side_effect=fail_pointer_replace,
        ):
            with self.assertRaises(OSError):
                self.storage.create_memory(memory)

        # Retry should not be blocked by an incomplete entry.
        self.storage.create_memory(memory)

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertIsNotNone(result)
        self.assertEqual(result.content, "Original")

    def test_failed_create_due_to_invalid_metadata_can_be_retried(self):
        memory = self.make_memory()
        memory.metadata = {"invalid": object()}

        with self.assertRaises(TypeError):
            self.storage.create_memory(memory)

        memory.metadata = {}

        self.storage.create_memory(memory)

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertIsNotNone(result)

    # ---------------------------------------------------------
    # 2. Failed update must not mutate caller object
    # ---------------------------------------------------------

    def test_failed_update_preserves_original_timestamp(self):
        memory = self.make_memory()
        self.storage.create_memory(memory)

        old_timestamp = memory.updated_at
        memory.content = "New content"
        memory.metadata = {"invalid": object()}

        with self.assertRaises(TypeError):
            self.storage.update_memory(
                memory,
                old_timestamp,
            )

        self.assertEqual(memory.updated_at, old_timestamp)

        result = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        self.assertEqual(result.content, "Original")

    # ---------------------------------------------------------
    # 3. Read/delete concurrency
    # ---------------------------------------------------------

    def test_read_and_delete_do_not_produce_partial_read(self):
        memory = self.make_memory()
        self.storage.create_memory(memory)

        pointer_read = threading.Event()
        allow_read = threading.Event()
        delete_started = threading.Event()
        delete_finished = threading.Event()

        original_read_text = Path.read_text

        def controlled_read_text(path, *args, **kwargs):
            result = original_read_text(path, *args, **kwargs)

            if path.name == "current.json":
                pointer_read.set()

                if not allow_read.wait(timeout=10):
                    raise TimeoutError("Reader was not released")

            return result

        reader_result = []
        reader_errors = []

        def reader():
            try:
                reader_result.append(
                    self.storage.read_memory(
                        memory.id,
                        memory.scope,
                    )
                )
            except Exception as error:
                reader_errors.append(error)

        def deleter():
            delete_started.set()

            try:
                self.storage.delete_memory(
                    memory.id,
                    memory.scope,
                )
            finally:
                delete_finished.set()

        with patch.object(
            Path,
            "read_text",
            controlled_read_text,
        ):
            read_thread = threading.Thread(target=reader)
            read_thread.start()

            self.assertTrue(
                pointer_read.wait(timeout=5),
                "Reader did not reach pointer read",
            )

            delete_thread = threading.Thread(target=deleter)
            delete_thread.start()

            self.assertTrue(delete_started.wait(timeout=5))

            # If read holds a compatible lock, deletion should wait.
            # If it does not, deletion can finish before read resumes.
            delete_finished.wait(timeout=0.3)

            allow_read.set()

            read_thread.join(timeout=10)
            delete_thread.join(timeout=10)

        self.assertFalse(read_thread.is_alive())
        self.assertFalse(delete_thread.is_alive())

        self.assertEqual(
            reader_errors,
            [],
            f"Read failed during concurrent deletion: {reader_errors}",
        )

        if reader_result and reader_result[0] is not None:
            self.assertEqual(
                reader_result[0].content,
                "Original",
            )

        self.assertIsNone(
            self.storage.read_memory(
                memory.id,
                memory.scope,
            )
        )

    # ---------------------------------------------------------
    # 4. Symlink escape protection
    # ---------------------------------------------------------

    def test_project_symlink_cannot_escape_storage_root(self):
        outside = self.root.parent / (
            f"{self.root.name}_outside"
        )
        outside.mkdir()

        project_link = self.storage.projects_dir / "linked_project"

        try:
            project_link.symlink_to(
                outside,
                target_is_directory=True,
            )
        except (OSError, NotImplementedError):
            self.skipTest("Directory symlinks are unavailable")

        memory = MemoryEntry(
            id="escaped_memory",
            content="Must remain inside storage",
            scope=MemoryScope.PROJECT,
            project_id="linked_project",
        )

        try:
            with self.assertRaises(ValueError):
                self.storage.create_memory(memory)

            self.assertFalse(
                (outside / "escaped_memory").exists()
            )
        finally:
            project_link.unlink(missing_ok=True)
            if outside.exists():
                import shutil
                shutil.rmtree(outside)

    # ---------------------------------------------------------
    # 5. Concurrent update and delete
    # ---------------------------------------------------------

    def test_concurrent_update_and_delete_leave_consistent_state(self):
        memory = self.make_memory()
        self.storage.create_memory(memory)

        barrier = threading.Barrier(2)
        outcomes = []

        def updater():
            current = self.storage.read_memory(
                memory.id,
                memory.scope,
            )

            current.content = "Updated"
            barrier.wait()

            try:
                self.storage.update_memory(
                    current,
                    current.updated_at,
                )
                outcomes.append("updated")
            except (RuntimeError, FileNotFoundError):
                outcomes.append("update_rejected")

        def deleter():
            barrier.wait()

            try:
                self.storage.delete_memory(
                    memory.id,
                    memory.scope,
                )
                outcomes.append("deleted")
            except FileNotFoundError:
                outcomes.append("delete_rejected")

        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [
                executor.submit(updater),
                executor.submit(deleter),
            ]

            for future in futures:
                future.result(timeout=10)

        self.assertEqual(len(outcomes), 2)

        final_memory = self.storage.read_memory(
            memory.id,
            memory.scope,
        )

        # Either update happened before deletion, or deletion
        # happened first and the update was rejected.
        self.assertIsNone(final_memory)

    # ---------------------------------------------------------
    # 6. Corrupted metadata
    # ---------------------------------------------------------

    def test_corrupted_metadata_json_is_not_silently_accepted(self):
        memory = self.make_memory()
        self.storage.create_memory(memory)

        entry_dir = self.storage._get_entry_dir(
            memory.id,
            memory.scope,
        )

        import json

        pointer = json.loads(
            (entry_dir / "current.json").read_text(
                encoding="utf-8"
            )
        )

        metadata_path = (
            entry_dir
            / "generations"
            / pointer["generation"]
            / "metadata.json"
        )

        metadata_path.write_text(
            "{ invalid json",
            encoding="utf-8",
        )

        with self.assertRaises(ValueError):
            self.storage.read_memory(
                memory.id,
                memory.scope,
            )

    # ---------------------------------------------------------
    # 7. Corrupted content must not change memory identity
    # ---------------------------------------------------------

    def test_corrupted_metadata_identity_is_rejected(self):
        memory = self.make_memory()
        self.storage.create_memory(memory)

        entry_dir = self.storage._get_entry_dir(
            memory.id,
            memory.scope,
        )

        import json

        pointer = json.loads(
            (entry_dir / "current.json").read_text(
                encoding="utf-8"
            )
        )

        metadata_path = (
            entry_dir
            / "generations"
            / pointer["generation"]
            / "metadata.json"
        )

        metadata = json.loads(
            metadata_path.read_text(encoding="utf-8")
        )

        metadata["id"] = "another_memory"

        metadata_path.write_text(
            json.dumps(metadata),
            encoding="utf-8",
        )

        with self.assertRaises(RuntimeError):
            self.storage.read_memory(
                memory.id,
                memory.scope,
            )


if __name__ == "__main__":
    unittest.main()

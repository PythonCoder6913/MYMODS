from unittest.mock import patch
import tempfile
import unittest
from unittest.mock import patch
from pmm_core.versioning import (
    LocalVersionRepository,
    VersioningEngine,
)

class TestVersioning(unittest.TestCase):

    def test_retry_repairs_latest_pointer_after_restore_pointer_failure(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            repository = LocalVersionRepository(temp_dir)
            engine = VersioningEngine(repository)

            memory_id = "restore_retry_test"

            v1 = engine.create_initial_version(
                memory_id,
                "Original content\n",
            )

            v2 = engine.create_version(
                memory_id,
                "Updated content\n",
            )

            transaction_id = "tx-restore-001"

            with patch.object(
                repository,
                "set_latest_version_id",
                side_effect=OSError("Simulated pointer write failure"),
            ):
                with self.assertRaises(OSError):
                    engine.restore_version(
                        memory_id,
                        v1.id,
                        transaction_id=transaction_id,
                    )

            self.assertEqual(
                len(repository.list_versions(memory_id)),
                3,
            )
            self.assertEqual(
                repository.get_latest_version_id(memory_id),
                v2.id,
            )

            retried = engine.restore_version(
                memory_id,
                v1.id,
                transaction_id=transaction_id,
            )

            self.assertEqual(
                len(repository.list_versions(memory_id)),
                3,
            )
            self.assertEqual(
                repository.get_latest_version_id(memory_id),
                retried.id,
            )
            self.assertEqual(retried.restored_from, v1.id)
            
    def test_retry_repairs_latest_pointer_after_initial_pointer_failure(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            repository = LocalVersionRepository(temp_dir)
            engine = VersioningEngine(repository)

            transaction_id = "tx-initial-001"
            content = "Initial content\n"

            with patch.object(
                repository,
                "set_latest_version_id",
                side_effect=OSError("Simulated pointer write failure"),
            ):
                with self.assertRaises(OSError):
                    engine.create_initial_version(
                        "initial_retry_test",
                        content,
                        transaction_id=transaction_id,
                    )

            self.assertEqual(
                len(repository.list_versions("initial_retry_test")),
                1,
            )
            self.assertIsNone(
                repository.get_latest_version_id("initial_retry_test")
            )

            retried = engine.create_initial_version(
                "initial_retry_test",
                content,
                transaction_id=transaction_id,
            )

            self.assertEqual(
                repository.get_latest_version_id("initial_retry_test"),
                retried.id,
            )
            self.assertEqual(
                len(repository.list_versions("initial_retry_test")),
                1,
            )

    def test_retry_repairs_latest_pointer_after_pointer_write_failure(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            repository = LocalVersionRepository(temp_dir)
            engine = VersioningEngine(repository)

            memory_id = "retry_test"

            v1 = engine.create_initial_version(
                memory_id,
                "Original content\n",
            )

            transaction_id = "tx-update-001"
            new_content = "Updated content\n"

            # Simulate a failure after the version has been saved.
            with patch.object(
                repository,
                "set_latest_version_id",
                side_effect=OSError("Simulated pointer write failure"),
            ):
                with self.assertRaises(OSError):
                    engine.create_version(
                        memory_id,
                        new_content,
                        transaction_id=transaction_id,
                    )

            # The version exists, but latest still points to v1.
            saved_versions = repository.list_versions(memory_id)
            self.assertEqual(len(saved_versions), 2)
            self.assertEqual(
                repository.get_latest_version_id(memory_id),
                v1.id,
            )

            # Retry the same transaction.
            retried = engine.create_version(
                memory_id,
                new_content,
                transaction_id=transaction_id,
            )

            self.assertEqual(len(repository.list_versions(memory_id)), 2)

            # Retry must repair the latest pointer.
            self.assertEqual(
                repository.get_latest_version_id(memory_id),
                retried.id,
            )
    def test_versioning_lifecycle(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            repository = LocalVersionRepository(temp_dir)
            engine = VersioningEngine(
                repository,
                snapshot_interval=20
            )

            memory_id = "versioning_test"

            # Initial snapshot
            v1 = engine.create_initial_version(
                memory_id,
                "Hello world\n"
            )

            # Create delta
            v2 = engine.create_version(
                memory_id,
                "Hello world\nFrom PMM\n"
            )

            self.assertEqual(v2.change_type, "delta")

            # Reconstruct
            self.assertEqual(
                engine.reconstruct(memory_id, v2.id),
                "Hello world\nFrom PMM\n"
            )

            # Restore V1 as a new version
            v3 = engine.restore_version(
                memory_id,
                v1.id
            )

            self.assertEqual(v3.version_number, 3)
            self.assertEqual(v3.restored_from, v1.id)

            self.assertEqual(
                engine.reconstruct(memory_id, v3.id),
                "Hello world\n"
            )

            # History remains linear
            versions = engine.list_versions(memory_id)

            self.assertEqual(len(versions), 3)
            self.assertEqual(
                versions[-1].parent_version_id,
                v2.id
            )


if __name__ == "__main__":
    unittest.main()

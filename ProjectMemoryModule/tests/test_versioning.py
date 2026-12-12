
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from storage_data.version_repository import LocalVersionRepository
from storage_operations.versioning_engine import VersioningEngine


class TestVersioning(unittest.TestCase):

    def test_versioning_lifecycle(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            repository = LocalVersionRepository(temp_dir)
            engine = VersioningEngine(
                repository,
                snapshot_interval=20
            )

            memory_id = "versioning_test"

            v1 = engine.create_initial_version(
                memory_id,
                "Hello world\n"
            )

            v2 = engine.create_version(
                memory_id,
                "Hello world\nFrom PMM\n"
            )

            self.assertEqual(v2.change_type, "delta")

            self.assertEqual(
                engine.reconstruct(memory_id, v2.id),
                "Hello world\nFrom PMM\n"
            )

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

            versions = engine.list_versions(memory_id)

            self.assertEqual(len(versions), 3)
            self.assertEqual(
                versions[-1].parent_version_id,
                v2.id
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

            saved_versions = repository.list_versions(memory_id)

            self.assertEqual(len(saved_versions), 2)
            self.assertEqual(
                repository.get_latest_version_id(memory_id),
                v1.id,
            )

            retried = engine.create_version(
                memory_id,
                new_content,
                transaction_id=transaction_id,
            )

            self.assertEqual(len(repository.list_versions(memory_id)), 2)
            self.assertEqual(
                repository.get_latest_version_id(memory_id),
                retried.id,
            )

    def test_retry_repairs_latest_pointer_after_initial_pointer_failure(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            repository = LocalVersionRepository(temp_dir)
            engine = VersioningEngine(repository)

            memory_id = "initial_retry_test"
            transaction_id = "tx-initial-001"
            content = "Initial content\n"

            with patch.object(
                repository,
                "set_latest_version_id",
                side_effect=OSError("Simulated pointer write failure"),
            ):
                with self.assertRaises(OSError):
                    engine.create_initial_version(
                        memory_id,
                        content,
                        transaction_id=transaction_id,
                    )

            self.assertEqual(
                len(repository.list_versions(memory_id)),
                1,
            )
            self.assertIsNone(
                repository.get_latest_version_id(memory_id)
            )

            retried = engine.create_initial_version(
                memory_id,
                content,
                transaction_id=transaction_id,
            )

            self.assertEqual(
                repository.get_latest_version_id(memory_id),
                retried.id,
            )
            self.assertEqual(
                len(repository.list_versions(memory_id)),
                1,
            )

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

    def test_two_threads_create_versions_from_same_parent(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            repository = LocalVersionRepository(temp_dir)
            engine = VersioningEngine(repository)

            memory_id = "two_thread_test"

            v1 = engine.create_initial_version(
                memory_id,
                "Initial content\n",
            )

            barrier = threading.Barrier(2)

            def create_concurrently(content):
                barrier.wait(timeout=10)
                return engine.create_version(memory_id, content)

            with ThreadPoolExecutor(max_workers=2) as executor:
                futures = [
                    executor.submit(
                        create_concurrently,
                        "Content A\n",
                    ),
                    executor.submit(
                        create_concurrently,
                        "Content B\n",
                    ),
                ]

                results = [future.result(timeout=15) for future in futures]

            versions = repository.list_versions(memory_id)
            numbers = sorted(
                version.version_number for version in versions
            )

            self.assertEqual(numbers, [1, 2, 3])
            self.assertEqual(len({v.id for v in results}), 2)

            versions_by_number = {
                version.version_number: version
                for version in versions
            }

            self.assertEqual(
                versions_by_number[2].parent_version_id,
                v1.id,
            )
            self.assertEqual(
                versions_by_number[3].parent_version_id,
                versions_by_number[2].id,
            )

            latest_id = repository.get_latest_version_id(memory_id)
            self.assertEqual(latest_id, versions_by_number[3].id)

    def test_many_threads_create_versions_concurrently(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            repository = LocalVersionRepository(temp_dir)
            engine = VersioningEngine(repository)

            memory_id = "many_thread_test"
            thread_count = 10

            engine.create_initial_version(
                memory_id,
                "Initial content\n",
            )

            barrier = threading.Barrier(thread_count)

            def create_concurrently(index):
                barrier.wait(timeout=10)
                return engine.create_version(
                    memory_id,
                    f"Content {index}\n",
                )

            with ThreadPoolExecutor(
                max_workers=thread_count
            ) as executor:
                futures = [
                    executor.submit(create_concurrently, index)
                    for index in range(thread_count)
                ]

                results = [
                    future.result(timeout=20)
                    for future in futures
                ]

            versions = repository.list_versions(memory_id)
            numbers = sorted(
                version.version_number for version in versions
            )

            expected_numbers = list(
                range(1, thread_count + 2)
            )

            self.assertEqual(numbers, expected_numbers)
            self.assertEqual(
                len({version.id for version in results}),
                thread_count,
            )

            latest_version = max(
                versions,
                key=lambda version: version.version_number,
            )

            self.assertEqual(
                repository.get_latest_version_id(memory_id),
                latest_version.id,
            )


if __name__ == "__main__":
    unittest.main()

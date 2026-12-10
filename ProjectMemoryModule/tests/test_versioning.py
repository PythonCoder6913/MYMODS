
import tempfile
import unittest

from pmm_core.versioning import (
    LocalVersionRepository,
    VersioningEngine,
)


class TestVersioning(unittest.TestCase):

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

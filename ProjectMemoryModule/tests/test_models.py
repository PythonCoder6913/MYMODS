
import unittest

from storage_data.models import (
    MemoryEntry,
    MemoryScope,
    MemoryRelationship,
)


class TestMemoryEntry(unittest.TestCase):

    def test_create_global_memory(self):
        memory = MemoryEntry(
            content="This is a global memory.",
            scope=MemoryScope.GLOBAL,
        )

        self.assertEqual(memory.scope, MemoryScope.GLOBAL)
        self.assertIsNone(memory.project_id)
        self.assertTrue(memory.id)

    def test_create_project_memory(self):
        memory = MemoryEntry(
            content="This is a project memory.",
            scope=MemoryScope.PROJECT,
            project_id="project-001",
        )

        self.assertEqual(memory.project_id, "project-001")

    def test_project_memory_requires_project_id(self):
        with self.assertRaises(ValueError):
            MemoryEntry(
                content="Invalid project memory.",
                scope=MemoryScope.PROJECT,
            )

    def test_global_memory_rejects_project_id(self):
        with self.assertRaises(ValueError):
            MemoryEntry(
                content="Invalid global memory.",
                scope=MemoryScope.GLOBAL,
                project_id="project-001",
            )

    def test_empty_content_is_rejected(self):
        with self.assertRaises(ValueError):
            MemoryEntry(
                content="   ",
                scope=MemoryScope.GLOBAL,
            )

    def test_relationship_creation(self):
        relationship = MemoryRelationship(
            target_id="memory-002",
            relation_type="references",
        )

        self.assertEqual(relationship.target_id, "memory-002")
        self.assertEqual(relationship.relation_type, "references")


if __name__ == "__main__":
    unittest.main()

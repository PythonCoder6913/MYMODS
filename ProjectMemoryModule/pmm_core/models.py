"""Compatibility exports. New code should import from storage_data."""
from storage_data.models import MemoryEntry, MemoryScope, MemoryRelationship
__all__ = ["MemoryEntry", "MemoryScope", "MemoryRelationship"]

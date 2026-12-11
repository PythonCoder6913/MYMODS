import os
import uuid
import json
import re
from datetime import datetime
from pathlib import Path


GENERATION_PATTERN = re.compile(r"^[0-9a-f]{32}$")


class StorageRecovery:
    def __init__(self, root: str | Path):
        self.root = Path(root).expanduser().resolve()

    def restore_generation(
        self,
        entry_dir: str | Path,
        generation_id: str,
        expected_scope: str | None = None,
        expected_project_id: str | None = None
    ) -> None:
        """
        Restore an entry to a previously valid generation.

        This operation only changes the current generation pointer.
        Existing generations are preserved.
        """

        entry_dir = Path(entry_dir).resolve()

        if not entry_dir.is_relative_to(self.root):
            raise ValueError("Entry directory is outside storage root.")

        if not entry_dir.is_dir():
            raise FileNotFoundError("Entry directory does not exist.")

        if not GENERATION_PATTERN.fullmatch(generation_id):
            raise ValueError("Invalid generation ID.")

        generations_dir = entry_dir / "generations"
        generation_dir = generations_dir / generation_id

        if not self._validate_generation(generation_dir, entry_dir):
            raise ValueError("Generation is invalid or does not exist.")

        metadata_path = generation_dir / "metadata.json"
        metadata = json.loads(
            metadata_path.read_text(encoding="utf-8")
        )

        if expected_scope is not None:
            if metadata.get("scope") != expected_scope:
                raise ValueError("Generation scope mismatch.")

        if metadata.get("id") != entry_dir.name:
            raise ValueError("Generation entry ID mismatch.")

        if (
            expected_project_id is not None
            and metadata.get("project_id") != expected_project_id
        ):
            raise ValueError("Generation project ID mismatch.")

        pointer_path = entry_dir / "current.json"
        temporary_path = entry_dir / f".current-{uuid.uuid4().hex}.tmp"

        try:
            with temporary_path.open("w", encoding="utf-8") as file:
                json.dump(
                    {"generation": generation_id},
                    file,
                    indent=4
                )
                file.flush()
                os.fsync(file.fileno())

            os.replace(temporary_path, pointer_path)

        finally:
            if temporary_path.exists():
                temporary_path.unlink()
                
    def _validate_generation(self, generation_dir: Path, entry_dir: Path):
        metadata_path = generation_dir / "metadata.json"
        content_path = generation_dir / "content.md"

        if not metadata_path.is_file() or not content_path.is_file():
            return False

        try:
            metadata = json.loads(
                metadata_path.read_text(encoding="utf-8")
            )

            if not isinstance(metadata, dict):
                return False

            if metadata.get("id") != entry_dir.name:
                return False

            if metadata.get("scope") not in ("global", "project"):
                return False

            if not isinstance(metadata.get("metadata"), dict):
                return False

            if not isinstance(metadata.get("relationships"), list):
                return False

            if metadata["scope"] == "global":
                if metadata.get("project_id") is not None:
                    return False

            elif not isinstance(metadata.get("project_id"), str):
                return False

            datetime.fromisoformat(metadata["created_at"])
            datetime.fromisoformat(metadata["updated_at"])

            for relationship in metadata["relationships"]:
                if not isinstance(relationship, dict):
                    return False

                if not isinstance(relationship.get("target_id"), str):
                    return False

                if not isinstance(relationship.get("relation_type"), str):
                    return False

            content_path.read_text(encoding="utf-8")

            return True

        except (OSError, ValueError, TypeError, KeyError):
            return False

    def inspect_entry(self, entry_dir: str | Path) -> dict:
        entry_dir = Path(entry_dir).resolve()

        if not entry_dir.is_relative_to(self.root):
            raise ValueError("Entry directory is outside storage root.")

        result = {
            "status": "unknown",
            "current_generation": None,
            "valid_generations": [],
            "orphan_generations": [],
            "problems": [],
        }

        if not entry_dir.is_dir():
            result["status"] = "missing"
            result["problems"].append("Entry directory does not exist.")
            return result

        generations_dir = entry_dir / "generations"
        pointer_path = entry_dir / "current.json"

        if not generations_dir.is_dir():
            result["status"] = "corrupted"
            result["problems"].append("Generations directory is missing.")
            return result

        valid_generations = []

        for generation_dir in generations_dir.iterdir():
            if not generation_dir.is_dir():
                continue

            if not GENERATION_PATTERN.fullmatch(generation_dir.name):
                continue

            if self._validate_generation(generation_dir, entry_dir):
                valid_generations.append(generation_dir.name)

        result["valid_generations"] = valid_generations

        if not pointer_path.is_file():
            result["problems"].append("Current pointer is missing.")
            result["orphan_generations"] = valid_generations
            result["status"] = (
                "recoverable" if valid_generations else "corrupted"
            )
            return result

        try:
            pointer = json.loads(
                pointer_path.read_text(encoding="utf-8")
            )

            if not isinstance(pointer, dict):
                raise ValueError("Pointer must be an object.")

            current = pointer.get("generation")

            if not isinstance(current, str):
                raise ValueError("Invalid generation ID.")

            if not GENERATION_PATTERN.fullmatch(current):
                raise ValueError("Invalid generation ID.")

            result["current_generation"] = current

            if current not in valid_generations:
                result["problems"].append(
                    "Current pointer references an invalid generation."
                )
                result["status"] = (
                    "recoverable" if valid_generations else "corrupted"
                )
            else:
                result["status"] = "healthy"

            result["orphan_generations"] = [
                generation
                for generation in valid_generations
                if generation != current
            ]

        except (OSError, ValueError, TypeError):
            result["problems"].append("Current pointer is invalid.")
            result["orphan_generations"] = valid_generations
            result["status"] = (
                "recoverable" if valid_generations else "corrupted"
            )

        return result

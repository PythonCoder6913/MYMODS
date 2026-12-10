
import json
import os
import threading

from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4


class TransactionLog:
    VALID_STATES = {
        "PREPARED",
        "STORAGE_COMMITTED",
        "VERSION_COMMITTED",
        "COMPLETED",
        "ABORTED",
        "NEEDS_RECOVERY",
    }

    FINAL_STATES = {"COMPLETED", "ABORTED"}

    def __init__(self, path: str | Path):
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def create_transaction(
        self,
        operation: str,
        memory_id: str,
        scope: str,
        project_id: str | None,
        before: dict[str, Any] | None,
        after: dict[str, Any] | None,
        expected_updated_at: str | None = None,
        target_version_id: str | None = None,
    ) -> str:
        transaction_id = uuid4().hex

        payload = {
            "operation": operation,
            "memory_id": memory_id,
            "scope": scope,
            "project_id": project_id,
            "before": before,
            "after": after,
            "expected_updated_at": expected_updated_at,
            "target_version_id": target_version_id,
        }

        self.append_event(
            transaction_id,
            "PREPARED",
            payload,
        )

        return transaction_id

    def append_event(
        self,
        transaction_id: str,
        state: str,
        payload: dict[str, Any] | None = None,
    ) -> None:
        if state not in self.VALID_STATES:
            raise ValueError("Invalid transaction state.")

        if not transaction_id:
            raise ValueError("Transaction ID cannot be empty.")

        event = {
            "transaction_id": transaction_id,
            "state": state,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "payload": payload,
        }

        encoded = (
            json.dumps(event, ensure_ascii=False) + "\n"
        ).encode("utf-8")

        with self._lock:
            self._remove_incomplete_tail()
            fd = os.open(
                self.path,
                os.O_WRONLY | os.O_CREAT | os.O_APPEND,
                0o600,
            )

            try:
                with os.fdopen(fd, "ab", closefd=True) as file:
                    file.write(encoded)
                    file.flush()
                    os.fsync(file.fileno())
            except Exception:
                raise

    def read_events(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []

        with self._lock:
            raw = self.path.read_bytes()

        lines = raw.splitlines(keepends=True)
        events = []

        for index, line in enumerate(lines):
            if not line.endswith(b"\n"):
                if index == len(lines) - 1:
                    # An incomplete final record may result
                    # from a process interruption.
                    break

                raise ValueError("Corrupted WAL record.")

            try:
                event = json.loads(line)
            except json.JSONDecodeError as error:
                raise ValueError(
                    "Corrupted WAL record."
                ) from error

            self._validate_event(event)
            events.append(event)

        return events

    def get_transactions(self) -> dict[str, list[dict[str, Any]]]:
        transactions = {}

        for event in self.read_events():
            transaction_id = event["transaction_id"]

            transactions.setdefault(
                transaction_id,
                []
            ).append(event)

        return transactions

    def get_incomplete_transactions(
        self,
    ) -> dict[str, list[dict[str, Any]]]:
        result = {}

        for transaction_id, events in self.get_transactions().items():
            latest_state = events[-1]["state"]

            if latest_state not in self.FINAL_STATES:
                result[transaction_id] = events

        return result

    @staticmethod
    def _validate_event(event: Any) -> None:
        if not isinstance(event, dict):
            raise ValueError("Invalid WAL event.")

        if not isinstance(event.get("transaction_id"), str):
            raise ValueError("Invalid transaction ID.")

        if event.get("state") not in TransactionLog.VALID_STATES:
            raise ValueError("Invalid transaction state.")

        if not isinstance(event.get("timestamp"), str):
            raise ValueError("Invalid transaction timestamp.")

        payload = event.get("payload")

        if payload is not None and not isinstance(payload, dict):
            raise ValueError("Invalid transaction payload.")


    def _remove_incomplete_tail(self) -> None:
        if not self.path.exists():
            return

        with self.path.open("r+b") as file:
            file.seek(0, os.SEEK_END)
            size = file.tell()

            if size == 0:
                return

            file.seek(-1, os.SEEK_END)

            if file.read(1) == b"\n":
                return

            file.seek(0)
            content = file.read()
            last_newline = content.rfind(b"\n")

            new_size = last_newline + 1

            file.truncate(new_size)
            file.flush()
            os.fsync(file.fileno())

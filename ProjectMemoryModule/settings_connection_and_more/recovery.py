
from dataclasses import dataclass
from typing import Any

from .transaction import TransactionLog


ALLOWED_TRANSITIONS = {
    "PREPARED": {
        "STORAGE_COMMITTED",
        "ABORTED",
        "NEEDS_RECOVERY",
    },
    "STORAGE_COMMITTED": {
        "VERSION_COMMITTED",
        "ABORTED",
        "NEEDS_RECOVERY",
    },
    "VERSION_COMMITTED": {
        "COMPLETED",
        "NEEDS_RECOVERY",
    },
    "NEEDS_RECOVERY": set(),
    "COMPLETED": set(),
    "ABORTED": set(),
}


@dataclass(frozen=True)
class RecoveryPlan:
    transaction_id: str
    operation: str
    last_state: str
    action: str
    payload: dict[str, Any]


class RecoveryManager:
    def __init__(self, transaction_log: TransactionLog):
        self.transaction_log = transaction_log

    def inspect(self) -> list[RecoveryPlan]:
        transactions = self.transaction_log.get_transactions()
        plans = []

        for transaction_id, events in transactions.items():
            self._validate_transaction(
                transaction_id,
                events,
            )

            last_event = events[-1]
            state = last_event["state"]

            if state in {"COMPLETED", "ABORTED"}:
                continue

            initial_payload = events[0]["payload"]

            plans.append(
                RecoveryPlan(
                    transaction_id=transaction_id,
                    operation=initial_payload["operation"],
                    last_state=state,
                    action=self._suggest_action(state),
                    payload=initial_payload,
                )
            )

        return plans

    @staticmethod
    def _suggest_action(state: str) -> str:
        actions = {
            "PREPARED": "INSPECT_STORAGE_AND_VERSION",
            "STORAGE_COMMITTED": "INSPECT_VERSION_HISTORY",
            "VERSION_COMMITTED": "VERIFY_AND_COMPLETE",
            "NEEDS_RECOVERY": "MANUAL_REVIEW",
        }

        return actions[state]

    @staticmethod
    def _validate_transaction(
        transaction_id: str,
        events: list[dict[str, Any]],
    ) -> None:
        if not events:
            raise ValueError("Transaction has no events.")

        if events[0]["state"] != "PREPARED":
            raise ValueError(
                "Transaction must begin with PREPARED."
            )

        previous_state = None

        for event in events:
            if event["transaction_id"] != transaction_id:
                raise ValueError("Transaction ID mismatch.")

            current_state = event["state"]

            if previous_state is not None:
                allowed = ALLOWED_TRANSITIONS[previous_state]

                if current_state not in allowed:
                    raise ValueError(
                        f"Invalid transaction transition: "
                        f"{previous_state} -> {current_state}"
                    )

            previous_state = current_state

        payload = events[0].get("payload")

        if not isinstance(payload, dict):
            raise ValueError("Missing transaction payload.")

        required_fields = {
            "operation",
            "memory_id",
            "scope",
            "project_id",
            "before",
            "after",
        }

        if not required_fields.issubset(payload):
            raise ValueError("Incomplete transaction payload.")

        if payload["operation"] not in {
            "create",
            "update",
            "restore",
        }:
            raise ValueError("Unknown transaction operation.")

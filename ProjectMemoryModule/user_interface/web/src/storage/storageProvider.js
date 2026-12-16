import {
	openMemoryDatabase,
	requestToPromise,
	transactionToPromise,
	STORES,
} from "./memoryDatabase";

const LOCAL_STORAGE_STORES = Object.values(STORES);

function estimateSerializedSize(value) {
	const serialized = JSON.stringify(value);
	return new TextEncoder().encode(serialized).byteLength;
}

export async function getLocalStorageOverview() {
	const database = await openMemoryDatabase();
	const transaction = database.transaction(LOCAL_STORAGE_STORES, "readonly");
	const completed = transactionToPromise(transaction);

	try {
		const records = await Promise.all(
			LOCAL_STORAGE_STORES.map((storeName) =>
				requestToPromise(transaction.objectStore(storeName).getAll())
			)
		);

		await completed;

		const pmmBytes = records.reduce(
			(total, storeRecords) => total + estimateSerializedSize(storeRecords),
			0
		);

		let originUsage = null;
		let originQuota = null;
		let isPersisted = null;

		if (navigator.storage?.estimate) {
			try {
				const estimate = await navigator.storage.estimate();
				originUsage = Number.isFinite(estimate.usage) ? estimate.usage : null;
				originQuota = Number.isFinite(estimate.quota) ? estimate.quota : null;
			} catch (error) {
				console.warn("Could not read browser storage estimate:", error);
			}
		}

		if (navigator.storage?.persisted) {
			try {
				isPersisted = await navigator.storage.persisted();
			} catch (error) {
				console.warn("Could not read persistent storage status:", error);
			}
		}

		return {
			provider: "Local",
			pmmBytes,
			originUsage,
			originQuota,
			isPersisted,
			measuredAt: new Date().toISOString(),
		};
	} catch (error) {
		try {
			transaction.abort();
		} catch {
			// The transaction may already be complete or aborted.
		}
		throw error;
	}
}

import {
	openMemoryDatabase,
	requestToPromise,
	transactionToPromise,
	STORES,
} from "./memoryDatabase";

const WORKSPACE_STORES = Object.values(STORES);

/**
 * Creates a portable snapshot of every PMM IndexedDB store.
 * This includes current workspace data, Global History, checkpoints,
 * deleted-project recovery data, and legacy version records.
 */
export async function createWorkspaceBundle() {
	const database = await openMemoryDatabase();
	const storeNames = WORKSPACE_STORES.filter((name) =>
		database.objectStoreNames.contains(name)
	);
	const transaction = database.transaction(storeNames, "readonly");
	const completed = transactionToPromise(transaction);

	try {
		const entries = await Promise.all(
			storeNames.map(async (storeName) => {
				const records = await requestToPromise(
					transaction.objectStore(storeName).getAll()
				);
				return [storeName, records];
			})
		);

		await completed;

		return {
			format: "project-memory-module-workspace",
			formatVersion: 1,
			exportedAt: new Date().toISOString(),
			stores: Object.fromEntries(entries),
		};
	} catch (error) {
		try {
			transaction.abort();
		} catch {
			// The transaction may already be complete or aborted.
		}
		await completed.catch(() => {});
		throw error;
	}
}

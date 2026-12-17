const DB_NAME = "pmm-provider-registry";
const DB_VERSION = 1;
const STORE = "providers";

function openProviderDatabase() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const database = request.result;
			if (!database.objectStoreNames.contains(STORE)) {
				database.createObjectStore(STORE, { keyPath: "id" });
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error || new Error("Could not open Provider Registry."));
	});
}

export async function getInstalledProviders() {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE, "readonly");
		const request = transaction.objectStore(STORE).getAll();
		request.onsuccess = () => resolve(request.result || []);
		request.onerror = () => reject(request.error || new Error("Could not read installed providers."));
		transaction.oncomplete = () => database.close();
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Provider Registry read failed."));
		};
	});
}

export async function saveProviderRecord(record) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE, "readwrite");
		transaction.objectStore(STORE).put(record);
		transaction.oncomplete = () => {
			database.close();
			resolve(record);
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not save provider record."));
		};
		transaction.onabort = () => {
			database.close();
			reject(transaction.error || new Error("Provider Registry write was aborted."));
		};
	});
}

export async function removeProviderRecord(providerId) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE, "readwrite");
		transaction.objectStore(STORE).delete(providerId);
		transaction.oncomplete = () => {
			database.close();
			resolve();
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not remove provider record."));
		};
		transaction.onabort = () => {
			database.close();
			reject(transaction.error || new Error("Provider Registry write was aborted."));
		};
	});
}

const DB_NAME = "pmm-provider-registry";
const DB_VERSION = 4;
const STORE = "providerData";

function openDatabase() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const database = request.result;
			if (!database.objectStoreNames.contains("providers")) database.createObjectStore("providers", { keyPath: "id" });
			if (!database.objectStoreNames.contains("providerPackages")) database.createObjectStore("providerPackages", { keyPath: "providerId" });
			if (!database.objectStoreNames.contains("providerPermissions")) database.createObjectStore("providerPermissions", { keyPath: "providerId" });
			if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: ["providerId", "key"] });
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error || new Error("Could not open provider private storage."));
	});
}

export async function handleProviderPrivateStorage(providerId, request) {
	if (!request || typeof request !== "object") throw new Error("Invalid private storage request.");
	const action = request.action;
	const key = request.key;
	if (action !== "list" && (typeof key !== "string" || !key || key.length > 256)) {
		throw new Error("Storage key must be a non-empty string up to 256 characters.");
	}
	if (action === "set" && (request.value === undefined || JSON.stringify(request.value).length > 1024 * 1024)) {
		throw new Error("Provider private storage values are limited to 1 MB.");
	}
	const database = await openDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE, action === "get" || action === "list" ? "readonly" : "readwrite");
		const store = transaction.objectStore(STORE);
		let result = null;
		if (action === "get") {
			const operation = store.get([providerId, key]);
			operation.onsuccess = () => { result = operation.result?.value ?? null; };
		} else if (action === "set") {
			store.put({ providerId, key, value: request.value, updatedAt: new Date().toISOString() });
			result = true;
		} else if (action === "delete") {
			store.delete([providerId, key]);
			result = true;
		} else if (action === "list") {
			const operation = store.getAll();
			operation.onsuccess = () => { result = operation.result.filter((item) => item.providerId === providerId).map((item) => item.key); };
		} else {
			database.close();
			reject(new Error("Unsupported provider storage action."));
			return;
		}
		transaction.oncomplete = () => { database.close(); resolve(result); };
		transaction.onerror = () => { database.close(); reject(transaction.error || new Error("Provider private storage operation failed.")); };
		transaction.onabort = () => { database.close(); reject(transaction.error || new Error("Provider private storage operation was aborted.")); };
	});
}

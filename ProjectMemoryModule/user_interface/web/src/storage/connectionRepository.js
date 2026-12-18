const DATABASE_NAME = "pmm-connections";
const DATABASE_VERSION = 1;
const STORE_NAME = "connections";

function openDatabase() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
		request.onupgradeneeded = () => {
			const database = request.result;
			if (!database.objectStoreNames.contains(STORE_NAME)) {
				const store = database.createObjectStore(STORE_NAME, { keyPath: "id" });
				store.createIndex("updatedAt", "updatedAt", { unique: false });
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error || new Error("Could not open Connections database."));
	});
}

export async function getAllConnections() {
	const database = await openDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE_NAME, "readonly");
		const request = transaction.objectStore(STORE_NAME).getAll();
		request.onsuccess = () => resolve((request.result || []).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))));
		request.onerror = () => reject(request.error || new Error("Could not load connections."));
		transaction.oncomplete = () => database.close();
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Connections read failed."));
		};
	});
}

export async function getConnectionById(connectionId) {
	const database = await openDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE_NAME, "readonly");
		const request = transaction.objectStore(STORE_NAME).get(connectionId);
		request.onsuccess = () => resolve(request.result || null);
		request.onerror = () => reject(request.error || new Error("Could not load connection."));
		transaction.oncomplete = () => database.close();
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Connection lookup failed."));
		};
	});
}

export async function saveConnection(connection) {
	if (!connection || typeof connection !== "object" || !connection.name?.trim()) {
		throw new Error("A connection name is required.");
	}
	if (!["ai", "service"].includes(connection.category)) throw new Error("Unsupported connection category.");
	if (!["mcp", "rest", "sdk"].includes(connection.protocol)) throw new Error("Unsupported connection protocol.");
	const database = await openDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE_NAME, "readwrite");
		const now = new Date().toISOString();
		const record = {
			...connection,
			id: connection.id || crypto.randomUUID(),
			name: connection.name.trim(),
			status: "configured",
			createdAt: connection.createdAt || now,
			updatedAt: now
		};
		transaction.objectStore(STORE_NAME).put(record);
		transaction.oncomplete = () => {
			database.close();
			resolve(record);
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not save connection."));
		};
		transaction.onabort = () => {
			database.close();
			reject(transaction.error || new Error("Connection save was cancelled."));
		};
	});
}

export async function removeConnection(connectionId) {
	const database = await openDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE_NAME, "readwrite");
		transaction.objectStore(STORE_NAME).delete(connectionId);
		transaction.oncomplete = () => {
			database.close();
			resolve();
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not remove connection."));
		};
	});
}


const DATABASE_NAME = "pmm-memory";
const DATABASE_VERSION = 5;

const STORES = {
	PROJECTS: "projects",
	FOLDERS: "folders",
	MEMORIES: "memories",

	// Legacy store. Preserved for backward compatibility.
	MEMORY_VERSIONS: "memoryVersions",

	// Versioning and History.
	ENTITY_SNAPSHOTS: "entitySnapshots",
	CHANGE_SETS: "changeSets",
	CHANGE_EVENTS: "changeEvents",

	// New global infrastructure.
	APP_META: "appMeta",
	DELETED_PROJECTS: "deletedProjects",
};

const INITIAL_PROJECTS = [
	{
		id: "project-1",
		name: "MYMODS",
		description: "Personal development projects",
	},
	{
		id: "project-2",
		name: "Science Notes",
		description: "Science and learning notes",
	},
];

let databasePromise = null;

function createIndexIfMissing(store, name, keyPath) {
	if (!store.indexNames.contains(name)) {
		store.createIndex(name, keyPath, {
			unique: false,
		});
	}
}

function createStoreIfMissing(database, name, options) {
	if (!database.objectStoreNames.contains(name)) {
		return database.createObjectStore(name, options);
	}

	return null;
}

export function openMemoryDatabase() {
	if (databasePromise) {
		return databasePromise;
	}

	databasePromise = new Promise((resolve, reject) => {
		const request = indexedDB.open(
			DATABASE_NAME,
			DATABASE_VERSION
		);

		request.onupgradeneeded = (event) => {
			const database = event.target.result;
			const transaction = event.target.transaction;

			// PROJECTS
			createStoreIfMissing(database, STORES.PROJECTS, {
				keyPath: "id",
			});

			const projectStore = transaction.objectStore(
				STORES.PROJECTS
			);

			if (event.oldVersion === 0) {
				for (const project of INITIAL_PROJECTS) {
					projectStore.add({
						...project,
						createdAt: new Date().toISOString(),
						updatedAt: new Date().toISOString(),
					});
				}
			}

			// FOLDERS
			createStoreIfMissing(database, STORES.FOLDERS, {
				keyPath: "id",
			});

			// MEMORIES
			createStoreIfMissing(database, STORES.MEMORIES, {
				keyPath: "id",
			});

			// LEGACY MEMORY VERSIONS
			createStoreIfMissing(database, STORES.MEMORY_VERSIONS, {
				keyPath: "id",
			});

			const folderStore = transaction.objectStore(
				STORES.FOLDERS
			);

			const memoryStore = transaction.objectStore(
				STORES.MEMORIES
			);

			createIndexIfMissing(folderStore, "folderId", "folderId");
			createIndexIfMissing(folderStore, "projectId", "projectId");

			createIndexIfMissing(memoryStore, "folderId", "folderId");
			createIndexIfMissing(memoryStore, "projectId", "projectId");
			createIndexIfMissing(memoryStore, "updatedAt", "updatedAt");

			// Assign legacy records to the original project.
			for (const store of [folderStore, memoryStore]) {
				const cursorRequest = store.openCursor();

				cursorRequest.onsuccess = () => {
					const cursor = cursorRequest.result;

					if (!cursor) return;

					const record = cursor.value;

					if (!record.projectId) {
						cursor.update({
							...record,
							projectId: "project-1",
						});
					}

					cursor.continue();
				};
			}

			// ENTITY SNAPSHOTS
			createStoreIfMissing(database, STORES.ENTITY_SNAPSHOTS, {
				keyPath: "id",
			});

			const snapshotStore = transaction.objectStore(
				STORES.ENTITY_SNAPSHOTS
			);

			createIndexIfMissing(snapshotStore, "projectId", "projectId");
			createIndexIfMissing(snapshotStore, "entityId", "entityId");
			createIndexIfMissing(snapshotStore, "entityType", "entityType");
			createIndexIfMissing(
				snapshotStore,
				"versionNumber",
				"versionNumber"
			);

			createIndexIfMissing(
				snapshotStore,
				"globalVersion",
				"globalVersion"
			);

			// CHANGE SETS
			createStoreIfMissing(database, STORES.CHANGE_SETS, {
				keyPath: "id",
			});

			const changeSetStore = transaction.objectStore(
				STORES.CHANGE_SETS
			);

			createIndexIfMissing(changeSetStore, "projectId", "projectId");
			createIndexIfMissing(
				changeSetStore,
				"versionNumber",
				"versionNumber"
			);
			createIndexIfMissing(changeSetStore, "createdAt", "createdAt");

			createIndexIfMissing(
				changeSetStore,
				"globalVersion",
				"globalVersion"
			);

			// CHANGE EVENTS
			createStoreIfMissing(database, STORES.CHANGE_EVENTS, {
				keyPath: "id",
			});

			const changeEventStore = transaction.objectStore(
				STORES.CHANGE_EVENTS
			);

			createIndexIfMissing(
				changeEventStore,
				"changeSetId",
				"changeSetId"
			);

			createIndexIfMissing(
				changeEventStore,
				"projectId",
				"projectId"
			);

			createIndexIfMissing(
				changeEventStore,
				"entityId",
				"entityId"
			);

			createIndexIfMissing(
				changeEventStore,
				"entityType",
				"entityType"
			);

			createIndexIfMissing(
				changeEventStore,
				"globalVersion",
				"globalVersion"
			);

			// GLOBAL APPLICATION METADATA
			createStoreIfMissing(database, STORES.APP_META, {
				keyPath: "key",
			});

			// DELETED PROJECTS
			// Stores recoverable Project snapshots.
			createStoreIfMissing(database, STORES.DELETED_PROJECTS, {
				keyPath: "projectId",
			});

			const deletedProjectStore = transaction.objectStore(
				STORES.DELETED_PROJECTS
			);

			createIndexIfMissing(
				deletedProjectStore,
				"deletedAt",
				"deletedAt"
			);

			createIndexIfMissing(
				deletedProjectStore,
				"deletionChangeSetId",
				"deletionChangeSetId"
			);
		};

		request.onsuccess = () => {
			const database = request.result;

			database.onversionchange = () => {
				database.close();
				databasePromise = null;
			};

			resolve(database);
		};

		request.onerror = () => {
			databasePromise = null;
			reject(request.error);
		};

		request.onblocked = () => {
			console.warn("PMM database upgrade is blocked.");
		};
	});

	return databasePromise;
}

export function requestToPromise(request) {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

export function transactionToPromise(transaction) {
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onerror = () => reject(transaction.error);
		transaction.onabort = () =>
			reject(
				transaction.error ||
					new Error("Transaction aborted.")
			);
	});
}

export { STORES };

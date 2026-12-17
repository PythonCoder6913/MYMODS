import {
	openMemoryDatabase,
	requestToPromise,
	transactionToPromise,
	STORES,
} from "./memoryDatabase";
import {
	appendWorkspaceReplacementChangeSet,
	createChangeEvent,
	initializeGlobalHistory,
} from "./versionRepository";

const STORE_NAMES = Object.values(STORES);
const REQUIRED_STORES = STORE_NAMES;

function assert(condition, message) {
	if (!condition) throw new Error(message);
}

function isRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function areRecordsEqual(left, right) {
	if (left === right) return true;
	if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
		return false;
	}
	if (Array.isArray(left) !== Array.isArray(right)) return false;
	const leftKeys = Object.keys(left).sort();
	const rightKeys = Object.keys(right).sort();
	if (leftKeys.length !== rightKeys.length) return false;
	for (let index = 0; index < leftKeys.length; index += 1) {
		if (leftKeys[index] !== rightKeys[index]) return false;
		if (!areRecordsEqual(left[leftKeys[index]], right[rightKeys[index]])) return false;
	}
	return true;
}

function validateUniqueIds(records, storeName, keyField) {
	const seen = new Set();

	for (const record of records) {
		assert(isRecord(record), `Workspace store "${storeName}" contains an invalid record.`);
		const key = record[keyField];
		assert(
			(typeof key === "string" && key.length > 0) ||
				(typeof key === "number" && Number.isFinite(key)),
			`A record in "${storeName}" is missing its "${keyField}" key.`
		);
		assert(!seen.has(key), `Workspace store "${storeName}" contains duplicate key "${key}".`);
		seen.add(key);
	}

	return seen;
}

/**
 * Validates a downloaded PMM bundle without modifying Local IndexedDB.
 * This function is safe to call before presenting a restore confirmation.
 */
export function validateWorkspaceBundle(bundle) {
	assert(isRecord(bundle), "The downloaded file is not a valid Workspace object.");
	assert(
		bundle.format === "project-memory-module-workspace",
		"This file is not a PMM Workspace bundle."
	);
	assert(bundle.formatVersion === 1, "This PMM Workspace format version is not supported.");
	assert(isRecord(bundle.stores), "The Workspace bundle is missing its data stores.");

	for (const storeName of REQUIRED_STORES) {
		assert(
			Array.isArray(bundle.stores[storeName]),
			`The Workspace bundle is missing required store "${storeName}".`
		);
	}

	for (const storeName of STORE_NAMES) {
		if (bundle.stores[storeName] !== undefined) {
			assert(
				Array.isArray(bundle.stores[storeName]),
				`Workspace store "${storeName}" must be an array.`
			);
		}
	}

	const projects = validateUniqueIds(
		bundle.stores[STORES.PROJECTS],
		STORES.PROJECTS,
		"id"
	);
	const folders = validateUniqueIds(
		bundle.stores[STORES.FOLDERS],
		STORES.FOLDERS,
		"id"
	);
	const memories = validateUniqueIds(
		bundle.stores[STORES.MEMORIES],
		STORES.MEMORIES,
		"id"
	);
	validateUniqueIds(bundle.stores[STORES.ENTITY_SNAPSHOTS], STORES.ENTITY_SNAPSHOTS, "id");
	const changeSets = validateUniqueIds(bundle.stores[STORES.CHANGE_SETS], STORES.CHANGE_SETS, "id");
	const events = validateUniqueIds(bundle.stores[STORES.CHANGE_EVENTS], STORES.CHANGE_EVENTS, "id");
	validateUniqueIds(bundle.stores[STORES.APP_META], STORES.APP_META, "key");
	validateUniqueIds(bundle.stores[STORES.DELETED_PROJECTS], STORES.DELETED_PROJECTS, "projectId");

	for (const folder of bundle.stores[STORES.FOLDERS]) {
		assert(
			typeof folder.projectId === "string" && projects.has(folder.projectId),
			`Folder "${folder.id}" references a Project that does not exist.`
		);
	}

	for (const memory of bundle.stores[STORES.MEMORIES]) {
		assert(
			typeof memory.projectId === "string" && projects.has(memory.projectId),
			`Memory "${memory.id}" references a Project that does not exist.`
		);
		if (memory.folderId) {
			const folder = bundle.stores[STORES.FOLDERS].find(
				(item) => item.id === memory.folderId
			);
			assert(
				folder,
				`Memory "${memory.id}" references a Folder that does not exist.`
			);
			assert(
				folder.projectId === memory.projectId,
				`Memory "${memory.id}" references a Folder in a different Project.`
			);
		}
	}

	const changeSetIds = changeSets;
	for (const event of bundle.stores[STORES.CHANGE_EVENTS]) {
		assert(
			typeof event.changeSetId === "string" && changeSetIds.has(event.changeSetId),
			`History event "${event.id}" references a missing Change Set.`
		);
	}

	const metadata = bundle.stores[STORES.APP_META].find(
		(item) => item.key === "globalVersion"
	);
	const maxHistoryVersion = bundle.stores[STORES.CHANGE_SETS].reduce(
		(maximum, changeSet) => Math.max(
			maximum,
			Number(changeSet.globalVersion ?? changeSet.versionNumber) || 0
		),
		1
	);
	assert(
		metadata && Number.isInteger(metadata.value) && metadata.value >= maxHistoryVersion,
		"Workspace Global History metadata is missing or inconsistent."
	);

	return {
		valid: true,
		storeCount: STORE_NAMES.filter((name) => Array.isArray(bundle.stores[name])).length,
		counts: Object.fromEntries(
			STORE_NAMES.map((name) => [name, bundle.stores[name]?.length || 0])
		),
		exportedAt: bundle.exportedAt || null,
	};
}

/**
 * Replaces the Local Workspace atomically after explicit caller confirmation.
 * Every included store is cleared and repopulated in one IndexedDB transaction.
 * If validation or any write fails, IndexedDB rolls back the entire transaction.
 */
export async function restoreWorkspaceBundle(bundle, options = {}) {
	assert(
		options.confirmReplace === true,
		"Workspace replacement requires explicit confirmation."
	);

	await initializeGlobalHistory();
	const preview = validateWorkspaceBundle(bundle);
	const database = await openMemoryDatabase();
	const availableStores = STORE_NAMES.filter((name) =>
		database.objectStoreNames.contains(name)
	);
	const transaction = database.transaction(availableStores, "readwrite");
	const completed = transactionToPromise(transaction);

	try {
		const projectStore = transaction.objectStore(STORES.PROJECTS);
		const folderStore = transaction.objectStore(STORES.FOLDERS);
		const memoryStore = transaction.objectStore(STORES.MEMORIES);
		const [currentProjects, currentFolders, currentMemories] = await Promise.all([
			requestToPromise(projectStore.getAll()),
			requestToPromise(folderStore.getAll()),
			requestToPromise(memoryStore.getAll()),
		]);

		const currentCollections = {
			projects: currentProjects,
			folders: currentFolders,
			memories: currentMemories,
		};
		const incomingCollections = {
			projects: bundle.stores[STORES.PROJECTS],
			folders: bundle.stores[STORES.FOLDERS],
			memories: bundle.stores[STORES.MEMORIES],
		};
		const entityDefinitions = [
			{ entityType: "project", collection: "projects" },
			{ entityType: "folder", collection: "folders" },
			{ entityType: "memory", collection: "memories" },
		];
		const historyEvents = [];

		for (const { entityType, collection } of entityDefinitions) {
			const beforeById = new Map(currentCollections[collection].map((item) => [item.id, item]));
			const afterById = new Map(incomingCollections[collection].map((item) => [item.id, item]));
			const entityIds = new Set([...beforeById.keys(), ...afterById.keys()]);

			for (const entityId of entityIds) {
				const before = beforeById.get(entityId) ?? null;
				const after = afterById.get(entityId) ?? null;
				if (areRecordsEqual(before, after)) continue;

				const action = after === null
					? "deleted"
					: before === null
						? "created"
						: entityType === "memory" && (before.folderId || "") !== (after.folderId || "")
							? "moved"
							: "updated";

				historyEvents.push(createChangeEvent({
					entityType,
					entityId,
					action,
					projectId: after?.projectId || before?.projectId || (entityType === "project" ? entityId : null),
					before,
					after,
				}));
			}
		}

		// Keep the local historical chain intact. Workspace stores are replaced,
		// while the provider Pull is recorded as a new Change Set and checkpoint.
		const preservedHistoryStores = new Set([
			STORES.ENTITY_SNAPSHOTS,
			STORES.CHANGE_SETS,
			STORES.CHANGE_EVENTS,
		]);
		const appMetaRecords = bundle.stores[STORES.APP_META] || [];
		const writeRequests = [];

		for (const storeName of availableStores) {
			if (preservedHistoryStores.has(storeName) || storeName === STORES.APP_META) continue;
			const store = transaction.objectStore(storeName);
			writeRequests.push(requestToPromise(store.clear()));
			for (const record of bundle.stores[storeName] || []) {
				writeRequests.push(requestToPromise(store.put(record)));
			}
		}

		// Import synchronized workspace metadata, but never import the remote
		// Global History counter or this browser's activity-display preference.
		const appMetaStore = transaction.objectStore(STORES.APP_META);
		for (const record of appMetaRecords) {
			if (record.key === "globalVersion" || record.key === "recentActivityRange") continue;
			writeRequests.push(requestToPromise(appMetaStore.put(record)));
		}

		await Promise.all(writeRequests);
		const changeSet = await appendWorkspaceReplacementChangeSet(
			transaction,
			historyEvents,
			options.provider || {}
		);
		await completed;

		return {
			restored: true,
			...preview,
			changeSet,
			preservedHistory: true,
			recordedEventCount: historyEvents.length,
		};
	} catch (error) {
		try {
			transaction.abort();
		} catch {
			// The transaction may already have completed or aborted.
		}
		await completed.catch(() => {});
		throw error;
	}
}

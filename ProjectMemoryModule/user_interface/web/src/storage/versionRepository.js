
import {
	openMemoryDatabase,
	requestToPromise,
	transactionToPromise,
	STORES,
} from "./memoryDatabase";

const GLOBAL_VERSION_KEY = "globalVersion";
const CHECKPOINT_INTERVAL_KEY = "checkpointInterval";
const RECENT_ACTIVITY_RANGE_KEY = "recentActivityRange";
const DEFAULT_RECENT_ACTIVITY_RANGE = "7d";
const DEFAULT_CHECKPOINT_INTERVAL = 10;
const WORKSPACE_ENTITY_ID = "workspace";

const HISTORY_TRANSACTION_STORES = [
	STORES.PROJECTS,
	STORES.FOLDERS,
	STORES.MEMORIES,
	STORES.ENTITY_SNAPSHOTS,
	STORES.CHANGE_SETS,
	STORES.CHANGE_EVENTS,
	STORES.APP_META,
];

function createId() {
	return crypto.randomUUID();
}

function cloneData(data) {
	if (data === undefined || data === null) {
		return data;
	}

	return structuredClone(data);
}

function createSnapshotId(globalVersion) {
	return `workspace:${globalVersion}`;
}

function isValidCheckpointInterval(value) {
	return Number.isInteger(value) && value >= 1;
}

async function getCheckpointIntervalFromTransaction(transaction) {
	const metadata = await requestToPromise(
		transaction
			.objectStore(STORES.APP_META)
			.get(CHECKPOINT_INTERVAL_KEY)
	);

	const value = metadata?.value;

	return isValidCheckpointInterval(value)
		? value
		: DEFAULT_CHECKPOINT_INTERVAL;
}

async function getWorkspaceState(transaction) {
	const projectStore = transaction.objectStore(STORES.PROJECTS);
	const folderStore = transaction.objectStore(STORES.FOLDERS);
	const memoryStore = transaction.objectStore(STORES.MEMORIES);

	const [projects, folders, memories] = await Promise.all([
		requestToPromise(projectStore.getAll()),
		requestToPromise(folderStore.getAll()),
		requestToPromise(memoryStore.getAll()),
	]);

	return {
		projects: cloneData(projects),
		folders: cloneData(folders),
		memories: cloneData(memories),
	};
}

function createWorkspaceSnapshot(globalVersion, state, reason) {
	return {
		id: createSnapshotId(globalVersion),
		entityType: "workspace",
		entityId: WORKSPACE_ENTITY_ID,
		globalVersion,
		versionNumber: globalVersion,
		snapshot: state,
		reason,
		createdAt: new Date().toISOString(),
	};
}

/**
 * Initializes the global history baseline.
 *
 * Version 1 represents the entire existing workspace.
 */
export async function initializeGlobalHistory() {
	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		HISTORY_TRANSACTION_STORES,
		"readwrite"
	);

	const completed = transactionToPromise(transaction);

	try {
		const metaStore = transaction.objectStore(STORES.APP_META);
		const snapshotStore = transaction.objectStore(
			STORES.ENTITY_SNAPSHOTS
		);

		const [metadata, checkpointMetadata] = await Promise.all([
			requestToPromise(metaStore.get(GLOBAL_VERSION_KEY)),
			requestToPromise(
				metaStore.get(CHECKPOINT_INTERVAL_KEY)
			),
		]);

		if (!isValidCheckpointInterval(checkpointMetadata?.value)) {
			await requestToPromise(
				metaStore.put({
					key: CHECKPOINT_INTERVAL_KEY,
					value: DEFAULT_CHECKPOINT_INTERVAL,
					updatedAt: new Date().toISOString(),
				})
			);
		}

		if (metadata) {
			await completed;
			return metadata.value;
		}

		const state = await getWorkspaceState(transaction);

		const snapshot = createWorkspaceSnapshot(
			1,
			state,
			"initial_snapshot"
		);

		await requestToPromise(snapshotStore.put(snapshot));

		await requestToPromise(
			metaStore.put({
				key: GLOBAL_VERSION_KEY,
				value: 1,
				updatedAt: new Date().toISOString(),
			})
		);

		await completed;

		return 1;
	} catch (error) {
		try {
			transaction.abort();
		} catch {
			// Transaction may already be inactive.
		}

		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Gets the configured checkpoint interval.
 */
export async function getCheckpointInterval() {
	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		[STORES.APP_META],
		"readonly"
	);

	const completed = transactionToPromise(transaction);

	try {
		const metadata = await requestToPromise(
			transaction
				.objectStore(STORES.APP_META)
				.get(CHECKPOINT_INTERVAL_KEY)
		);

		await completed;

		return isValidCheckpointInterval(metadata?.value)
			? metadata.value
			: DEFAULT_CHECKPOINT_INTERVAL;
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Updates the checkpoint interval.
 *
 * Existing checkpoints remain unchanged.
 */
export async function setCheckpointInterval(value) {
	if (!isValidCheckpointInterval(value)) {
		throw new Error(
			"Checkpoint interval must be a positive integer."
		);
	}

	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		[STORES.APP_META],
		"readwrite"
	);

	const completed = transactionToPromise(transaction);

	try {
		await requestToPromise(
			transaction.objectStore(STORES.APP_META).put({
				key: CHECKPOINT_INTERVAL_KEY,
				value,
				updatedAt: new Date().toISOString(),
			})
		);

		await completed;

		return value;
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Creates a Change Set inside an existing IndexedDB transaction.
 *
 * The caller must include HISTORY_TRANSACTION_STORES
 * in its readwrite transaction.
 *
 * One Change Set = one global version.
 */
export async function appendChangeSet(
	transaction,
	events,
	options = {}
) {
	if (!Array.isArray(events) || events.length === 0) {
		return null;
	}

	for (const event of events) {
		if (!event.entityType || !event.entityId || !event.action) {
			throw new Error(
				"Every Change Event requires entityType, entityId and action."
			);
		}
	}

	const metaStore = transaction.objectStore(STORES.APP_META);
	const changeSetStore = transaction.objectStore(STORES.CHANGE_SETS);
	const changeEventStore = transaction.objectStore(
		STORES.CHANGE_EVENTS
	);

	const [metadata, checkpointInterval] = await Promise.all([
		requestToPromise(metaStore.get(GLOBAL_VERSION_KEY)),
		getCheckpointIntervalFromTransaction(transaction),
	]);

	if (!metadata) {
		throw new Error(
			"Global history has not been initialized. Call initializeGlobalHistory first."
		);
	}

	const currentVersion = metadata.value;

	if (!Number.isInteger(currentVersion) || currentVersion < 1) {
		throw new Error("Global version metadata is invalid.");
	}

	const globalVersion = currentVersion + 1;
	const changeSetId = createId();
	const createdAt = new Date().toISOString();

	const changeSet = {
		id: changeSetId,
		globalVersion,
		versionNumber: globalVersion,
		projectId: options.projectId || null,
		description: options.description || "",
		reason: options.reason || "user_action",
		eventCount: events.length,
		createdAt,
	};

	await requestToPromise(changeSetStore.add(changeSet));

	for (let index = 0; index < events.length; index += 1) {
		const event = events[index];

		await requestToPromise(
			changeEventStore.add({
				id: createId(),
				changeSetId,
				globalVersion,
				projectId: event.projectId || options.projectId || null,
				entityType: event.entityType,
				entityId: event.entityId,
				action: event.action,
				before: cloneData(event.before ?? null),
				after: cloneData(event.after ?? null),
				relatedEntities: cloneData(
					event.relatedEntities || []
				),
				sequence: index + 1,
				createdAt,
			})
		);
	}

	await requestToPromise(
		metaStore.put({
			key: GLOBAL_VERSION_KEY,
			value: globalVersion,
			updatedAt: createdAt,
		})
	);

	if (globalVersion % checkpointInterval === 0) {
		const state = await getWorkspaceState(transaction);

		await requestToPromise(
			transaction
				.objectStore(STORES.ENTITY_SNAPSHOTS)
				.put(
					createWorkspaceSnapshot(
						globalVersion,
						state,
						"checkpoint"
					)
				)
		);
	}

	return changeSet;
}

/**
 * Creates a standardized Change Event.
 */
export function createChangeEvent({
	entityType,
	entityId,
	action,
	projectId = null,
	before = null,
	after = null,
	relatedEntities = [],
}) {
	return {
		entityType,
		entityId,
		action,
		projectId,
		before: cloneData(before),
		after: cloneData(after),
		relatedEntities: cloneData(relatedEntities),
	};
}

/**
 * Gets the current global version.
 */
export async function getCurrentGlobalVersion() {
	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		[STORES.APP_META],
		"readonly"
	);

	const completed = transactionToPromise(transaction);

	try {
		const metadata = await requestToPromise(
			transaction
				.objectStore(STORES.APP_META)
				.get(GLOBAL_VERSION_KEY)
		);

		await completed;

		return metadata?.value || 0;
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Gets the configured Recent Activity time range.
 */
export async function getRecentActivityRange() {
	const database = await openMemoryDatabase();
	const transaction = database.transaction([STORES.APP_META], "readonly");
	const completed = transactionToPromise(transaction);

	try {
		const metadata = await requestToPromise(
			transaction.objectStore(STORES.APP_META).get(RECENT_ACTIVITY_RANGE_KEY)
		);
		await completed;

		const validRanges = ["24h", "7d", "30d", "90d", "all"];
		return validRanges.includes(metadata?.value)
			? metadata.value
			: DEFAULT_RECENT_ACTIVITY_RANGE;
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Saves the Recent Activity time range in global workspace settings.
 */
export async function setRecentActivityRange(value) {
	const validRanges = ["24h", "7d", "30d", "90d", "all"];
	if (!validRanges.includes(value)) {
		throw new Error("Invalid Recent Activity time range.");
	}

	const database = await openMemoryDatabase();
	const transaction = database.transaction([STORES.APP_META], "readwrite");
	const completed = transactionToPromise(transaction);

	try {
		await requestToPromise(
			transaction.objectStore(STORES.APP_META).put({
				key: RECENT_ACTIVITY_RANGE_KEY,
				value,
				updatedAt: new Date().toISOString(),
			})
		);
		await completed;
		return value;
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Gets all global Change Sets with their events.
 */
export async function getGlobalHistory() {
	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		[STORES.CHANGE_SETS, STORES.CHANGE_EVENTS],
		"readonly"
	);

	const completed = transactionToPromise(transaction);

	try {
		const [changeSets, events] = await Promise.all([
			requestToPromise(
				transaction.objectStore(STORES.CHANGE_SETS).getAll()
			),
			requestToPromise(
				transaction.objectStore(STORES.CHANGE_EVENTS).getAll()
			),
		]);

		await completed;

		return changeSets
			.sort((a, b) => {
				const versionA = a.globalVersion ?? a.versionNumber ?? 0;
				const versionB = b.globalVersion ?? b.versionNumber ?? 0;

				return versionB - versionA;
			})
			.map((changeSet) => ({
				...changeSet,
				events: events
					.filter(
						(event) => event.changeSetId === changeSet.id
					)
					.sort((a, b) => a.sequence - b.sequence),
			}));
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Gets one complete Change Set.
 */
export async function getChangeSetDetail(changeSetId) {
	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		[STORES.CHANGE_SETS, STORES.CHANGE_EVENTS],
		"readonly"
	);

	const completed = transactionToPromise(transaction);

	try {
		const changeSet = await requestToPromise(
			transaction.objectStore(STORES.CHANGE_SETS).get(changeSetId)
		);

		if (!changeSet) {
			await completed;
			return null;
		}

		const events = await requestToPromise(
			transaction
				.objectStore(STORES.CHANGE_EVENTS)
				.index("changeSetId")
				.getAll(changeSetId)
		);

		await completed;

		return {
			...changeSet,
			events: events.sort(
				(a, b) => a.sequence - b.sequence
			),
		};
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Gets history involving a specific entity.
 * Related entities are included as well.
 */
export async function getEntityHistory(entityType, entityId) {
	const history = await getGlobalHistory();

	return history
		.map((changeSet) => ({
			...changeSet,
			events: changeSet.events.filter((event) => {
				const directMatch =
					event.entityType === entityType &&
					event.entityId === entityId;

				const relatedMatch = (
					event.relatedEntities || []
				).some(
					(entity) =>
						entity.entityType === entityType &&
						entity.entityId === entityId
				);

				return directMatch || relatedMatch;
			}),
		}))
		.filter((changeSet) => changeSet.events.length > 0);
}

/**
 * Gets the latest full workspace snapshot at or before
 * the requested global version.
 */
export async function getNearestWorkspaceSnapshot(targetVersion) {
	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		[STORES.ENTITY_SNAPSHOTS],
		"readonly"
	);

	const completed = transactionToPromise(transaction);

	try {
		const snapshots = await requestToPromise(
			transaction
				.objectStore(STORES.ENTITY_SNAPSHOTS)
				.getAll()
		);

		const candidates = snapshots
			.filter(
				(snapshot) =>
					snapshot.entityType === "workspace" &&
					(snapshot.globalVersion ?? snapshot.versionNumber) <=
						targetVersion
			)
			.sort(
				(a, b) =>
					(b.globalVersion ?? b.versionNumber) -
					(a.globalVersion ?? a.versionNumber)
			);

		await completed;

		return candidates[0] || null;
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

/**
 * Gets all snapshots for the global workspace.
 */
export async function getWorkspaceSnapshots() {
	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		[STORES.ENTITY_SNAPSHOTS],
		"readonly"
	);

	const completed = transactionToPromise(transaction);

	try {
		const snapshots = await requestToPromise(
			transaction
				.objectStore(STORES.ENTITY_SNAPSHOTS)
				.getAll()
		);

		await completed;

		return snapshots
			.filter((snapshot) => snapshot.entityType === "workspace")
			.sort(
				(a, b) =>
					(a.globalVersion ?? a.versionNumber) -
					(b.globalVersion ?? b.versionNumber)
			);
	} catch (error) {
		await completed.catch(() => {});
		throw error;
	}
}

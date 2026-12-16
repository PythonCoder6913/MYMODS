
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
		[
			STORES.CHANGE_SETS,
			STORES.CHANGE_EVENTS,
			STORES.ENTITY_SNAPSHOTS,
		],
		"readonly"
	);

	const completed = transactionToPromise(transaction);

	try {
		const [changeSets, events, snapshots] = await Promise.all([
			requestToPromise(
				transaction.objectStore(STORES.CHANGE_SETS).getAll()
			),
			requestToPromise(
				transaction.objectStore(STORES.CHANGE_EVENTS).getAll()
			),
			requestToPromise(
				transaction.objectStore(STORES.ENTITY_SNAPSHOTS).getAll()
			),
		]);

		await completed;

		const historyEntries = changeSets.map((changeSet) => ({
			...changeSet,
			events: events
				.filter((event) => event.changeSetId === changeSet.id)
				.sort((a, b) => a.sequence - b.sequence),
		}));

		// Version 1 is a full workspace snapshot, not a Change Set.
		// Surface it as its own history entry so a freshly reset history
		// never appears empty.
		const baseline = snapshots.find((snapshot) =>
			snapshot.entityType === "workspace" &&
			(snapshot.globalVersion ?? snapshot.versionNumber) === 1
		);

		if (
			baseline &&
			!historyEntries.some(
				(entry) => (entry.globalVersion ?? entry.versionNumber) === 1
			)
		) {
			historyEntries.push({
				id: baseline.id,
				globalVersion: 1,
				versionNumber: 1,
				description: baseline.reason === "history_reset_baseline"
					? "History reset baseline"
					: "Initial workspace snapshot",
				reason: baseline.reason || "initial_snapshot",
				eventCount: 0,
				createdAt: baseline.createdAt,
				events: [],
				isBaseline: true,
			});
		}

		return historyEntries.sort((a, b) => {
			const versionA = a.globalVersion ?? a.versionNumber ?? 0;
			const versionB = b.globalVersion ?? b.versionNumber ?? 0;
			return versionB - versionA;
		});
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
 * Reconstructs the complete workspace state at a specific global version.
 *
 * Starts from the nearest checkpoint at or before the requested version,
 * then replays every Change Event in version/sequence order.
 *
 * This is read-only: it never modifies the active workspace or its history.
 */
export async function reconstructWorkspaceAtVersion(targetVersion) {
	if (!Number.isInteger(targetVersion) || targetVersion < 1) {
		throw new Error("Target version must be a positive integer.");
	}

	const database = await openMemoryDatabase();
	const transaction = database.transaction(
		[
			STORES.APP_META,
			STORES.ENTITY_SNAPSHOTS,
			STORES.CHANGE_SETS,
			STORES.CHANGE_EVENTS,
		],
		"readonly"
	);
	const completed = transactionToPromise(transaction);

	try {
		const metaStore = transaction.objectStore(STORES.APP_META);
		const snapshotStore = transaction.objectStore(
			STORES.ENTITY_SNAPSHOTS
		);
		const changeSetStore = transaction.objectStore(STORES.CHANGE_SETS);
		const changeEventStore = transaction.objectStore(STORES.CHANGE_EVENTS);

		const [metadata, snapshots, changeSets, events] = await Promise.all([
			requestToPromise(metaStore.get(GLOBAL_VERSION_KEY)),
			requestToPromise(snapshotStore.getAll()),
			requestToPromise(changeSetStore.getAll()),
			requestToPromise(changeEventStore.getAll()),
		]);

		await completed;

		const currentVersion = metadata?.value;
		if (!Number.isInteger(currentVersion) || currentVersion < 1) {
			throw new Error("Global version metadata is missing or invalid.");
		}

		if (targetVersion > currentVersion) {
			throw new Error(
				`Version ${targetVersion} does not exist. Current version is ${currentVersion}.`
			);
		}

		const checkpoint = snapshots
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
			)[0];

		if (!checkpoint || !checkpoint.snapshot) {
			throw new Error(
				`No workspace checkpoint exists at or before version ${targetVersion}.`
			);
		}

		const checkpointVersion =
			checkpoint.globalVersion ?? checkpoint.versionNumber;

		const versionsToReplay = changeSets
			.filter((changeSet) => {
				const version =
					changeSet.globalVersion ?? changeSet.versionNumber;
				return version > checkpointVersion && version <= targetVersion;
			})
			.sort(
				(a, b) =>
					(a.globalVersion ?? a.versionNumber) -
					(b.globalVersion ?? b.versionNumber)
			);

		const expectedChangeSetCount = targetVersion - checkpointVersion;
		if (versionsToReplay.length !== expectedChangeSetCount) {
			throw new Error(
				"History is incomplete: one or more Change Sets are missing."
			);
		}

		for (let index = 0; index < versionsToReplay.length; index += 1) {
			const version =
				versionsToReplay[index].globalVersion ??
				versionsToReplay[index].versionNumber;
			if (version !== checkpointVersion + index + 1) {
				throw new Error(
					`History is incomplete at global version ${checkpointVersion + index + 1}.`
				);
			}
		}

		const replaySetIds = new Set(
			versionsToReplay.map((changeSet) => changeSet.id)
		);
		const replayEvents = events
			.filter((event) => replaySetIds.has(event.changeSetId))
			.sort((a, b) => {
				const versionA = a.globalVersion ?? 0;
				const versionB = b.globalVersion ?? 0;
				return versionA - versionB || (a.sequence || 0) - (b.sequence || 0);
			});

		for (const changeSet of versionsToReplay) {
			const setEvents = replayEvents.filter(
				(event) => event.changeSetId === changeSet.id
			);
			if (setEvents.length !== changeSet.eventCount) {
				throw new Error(
					`History is incomplete for Change Set ${changeSet.id}.`
				);
			}
		}

		const state = cloneData(checkpoint.snapshot);
		const collectionByEntityType = {
			project: "projects",
			folder: "folders",
			memory: "memories",
		};

		for (const event of replayEvents) {
			const collectionName = collectionByEntityType[event.entityType];
			if (!collectionName || !Array.isArray(state[collectionName])) {
				throw new Error(
					`Unsupported or invalid entity type in history: ${event.entityType}.`
				);
			}

			const collection = state[collectionName];
			const existingIndex = collection.findIndex(
				(item) => item.id === event.entityId
			);

			if (event.after === null || event.after === undefined) {
				if (existingIndex !== -1) {
					collection.splice(existingIndex, 1);
				}
				continue;
			}

			if (
				typeof event.after !== "object" ||
				event.after.id !== event.entityId
			) {
				throw new Error(
					`Invalid after-state for entity ${event.entityId}.`
				);
			}

			if (existingIndex === -1) {
				collection.push(cloneData(event.after));
			} else {
				collection[existingIndex] = cloneData(event.after);
			}
		}

		return {
			version: targetVersion,
			checkpointVersion,
			replayedChangeSets: versionsToReplay.length,
			replayedEvents: replayEvents.length,
			state,
		};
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

function areRecordsEqual(left, right) {
	if (left === right) return true;
	if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
		return false;
	}
	if (Array.isArray(left) !== Array.isArray(right)) return false;
	if (Array.isArray(left)) {
		return left.length === right.length &&
			left.every((value, index) => areRecordsEqual(value, right[index]));
	}
	const leftKeys = Object.keys(left).sort();
	const rightKeys = Object.keys(right).sort();
	return leftKeys.length === rightKeys.length &&
		leftKeys.every((key, index) =>
			key === rightKeys[index] && areRecordsEqual(left[key], right[key])
		);
}

function validateWorkspaceRelationships(state) {
	const projectIds = new Set(state.projects.map((item) => item.id));
	const folderById = new Map(state.folders.map((item) => [item.id, item]));

	for (const folder of state.folders) {
		if (!projectIds.has(folder.projectId)) {
			return `Folder "${folder.name || folder.id}" would have no existing Project.`;
		}
	}

	for (const memory of state.memories) {
		if (!projectIds.has(memory.projectId)) {
			return `Memory "${memory.title || memory.id}" would have no existing Project.`;
		}
		if (memory.folderId) {
			const folder = folderById.get(memory.folderId);
			if (!folder || folder.projectId !== memory.projectId) {
				return `Memory "${memory.title || memory.id}" would point to a missing or unrelated Folder.`;
			}
		}
	}

	return "";
}

/**
 * Restores the state immediately after one Change Set.
 *
 * Only entities recorded by the selected Change Set are restored.
 * Unrelated workspace data is preserved. The operation is atomic and
 * is recorded as a new Change Set describing the current-to-restored state.
 */
export async function restoreChangeSet(changeSetId) {
	if (!changeSetId) {
		throw new Error("A Change Set ID is required.");
	}

	const database = await openMemoryDatabase();
	const transaction = database.transaction(
		[...HISTORY_TRANSACTION_STORES, STORES.DELETED_PROJECTS],
		"readwrite"
	);
	const completed = transactionToPromise(transaction);

	try {
		const changeSetStore = transaction.objectStore(STORES.CHANGE_SETS);
		const eventStore = transaction.objectStore(STORES.CHANGE_EVENTS);
		const projectStore = transaction.objectStore(STORES.PROJECTS);
		const folderStore = transaction.objectStore(STORES.FOLDERS);
		const memoryStore = transaction.objectStore(STORES.MEMORIES);
		const deletedProjectStore = transaction.objectStore(STORES.DELETED_PROJECTS);

		const [changeSet, events, projects, folders, memories, deletedProjects] =
			await Promise.all([
				requestToPromise(changeSetStore.get(changeSetId)),
				requestToPromise(eventStore.index("changeSetId").getAll(changeSetId)),
				requestToPromise(projectStore.getAll()),
				requestToPromise(folderStore.getAll()),
				requestToPromise(memoryStore.getAll()),
				requestToPromise(deletedProjectStore.getAll()),
			]);

		if (!changeSet) throw new Error("The selected Change Set no longer exists.");
		if (!events.length || events.length !== changeSet.eventCount) {
			throw new Error("This Change Set has incomplete event data and cannot be restored safely.");
		}

		const collectionByEntityType = {
			project: "projects",
			folder: "folders",
			memory: "memories",
		};
		const storeByEntityType = {
			project: projectStore,
			folder: folderStore,
			memory: memoryStore,
		};
		const workingState = {
			projects: cloneData(projects),
			folders: cloneData(folders),
			memories: cloneData(memories),
		};
		const restoredEvents = [];
		const conflicts = [];

		// Process the selected Change Set in reverse sequence so compound
		// operations (such as deleting a Folder and moving its Memories)
		// are restored consistently.
		const orderedEvents = [...events].sort(
			(a, b) => (b.sequence || 0) - (a.sequence || 0)
		);

		for (const event of orderedEvents) {
			const collectionName = collectionByEntityType[event.entityType];
			if (!collectionName) {
				conflicts.push({
					entityType: event.entityType,
					entityId: event.entityId,
					name: event.entityId,
					reason: "Unsupported entity type.",
				});
				continue;
			}

			const collection = workingState[collectionName];
			const index = collection.findIndex((item) => item.id === event.entityId);
			const current = index === -1 ? null : collection[index];
			const desired = event.after ?? null;

			if (desired !== null && (typeof desired !== "object" || desired.id !== event.entityId)) {
				conflicts.push({
					entityType: event.entityType,
					entityId: event.entityId,
					name: event.entityId,
					reason: "The recorded version contains an invalid entity state.",
				});
				continue;
			}

			if (index !== -1) collection.splice(index, 1);
			if (desired !== null) collection.push(cloneData(desired));

			restoredEvents.push(createChangeEvent({
				entityType: event.entityType,
				entityId: event.entityId,
				action: desired === null
					? "deleted"
					: current === null
						? "created"
						: event.entityType === "memory" &&
							(current.folderId || "") !== (desired.folderId || "")
							? "moved"
							: "updated",
				projectId: desired?.projectId || current?.projectId || event.projectId || null,
				before: current,
				after: desired,
				relatedEntities: event.relatedEntities || [],
			}));
		}

		if (conflicts.length) {
			const error = new Error("Restore stopped because the selected Change Set contains invalid data.");
			error.name = "RestoreConflictError";
			error.conflicts = conflicts;
			throw error;
		}

		const relationshipError = validateWorkspaceRelationships(workingState);
		if (relationshipError) {
			const error = new Error("Restore would break the Project / Folder / Memory structure.");
			error.name = "RestoreConflictError";
			error.conflicts = [{
				entityType: "workspace",
				entityId: "workspace",
				name: "Workspace structure",
				reason: relationshipError,
			}];
			throw error;
		}

		// Apply only the entities touched by this Change Set.
		for (const event of restoredEvents) {
			const store = storeByEntityType[event.entityType];
			if (event.after === null) {
				await requestToPromise(store.delete(event.entityId));
			} else {
				await requestToPromise(store.put(cloneData(event.after)));
			}
		}

		// Remove archived Project data only when this selected version's
		// resulting state has the Project present again.
		const restoredProjectIds = new Set(
			restoredEvents
				.filter((event) => event.entityType === "project" && event.after)
				.map((event) => event.entityId)
		);
		for (const archive of deletedProjects) {
			if (restoredProjectIds.has(archive.projectId)) {
				await requestToPromise(deletedProjectStore.delete(archive.projectId));
			}
		}

		const restoredChangeSet = await appendChangeSet(
			transaction,
			restoredEvents,
			{
				description: `Restored workspace state from Change Set #${changeSet.globalVersion ?? changeSet.versionNumber}`,
				reason: "restore_version",
			}
		);

		await completed;
		return {
			originalChangeSetId: changeSetId,
			changeSet: restoredChangeSet,
			restoredEventCount: restoredEvents.length,
		};
	} catch (error) {
		try { transaction.abort(); } catch { /* Transaction may already be inactive. */ }
		await completed.catch(() => {});
		throw error;
	}
}


/** Delete historical records and establish a fresh baseline from live data. */
export async function deleteAllHistory() {
	const database = await openMemoryDatabase();
	const transaction = database.transaction(HISTORY_TRANSACTION_STORES, "readwrite");
	const completed = transactionToPromise(transaction);
	try {
		const state = await getWorkspaceState(transaction);
		const snapshots = transaction.objectStore(STORES.ENTITY_SNAPSHOTS);
		const changeSets = transaction.objectStore(STORES.CHANGE_SETS);
		const changeEvents = transaction.objectStore(STORES.CHANGE_EVENTS);
		await Promise.all([
			requestToPromise(snapshots.clear()),
			requestToPromise(changeSets.clear()),
			requestToPromise(changeEvents.clear()),
		]);
		const now = new Date().toISOString();
		await requestToPromise(snapshots.put(createWorkspaceSnapshot(1, state, "history_reset_baseline")));
		await requestToPromise(transaction.objectStore(STORES.APP_META).put({
			key: GLOBAL_VERSION_KEY,
			value: 1,
			updatedAt: now,
		}));
		await completed;
		return { globalVersion: 1, baselineCreated: true };
	} catch (error) {
		try { transaction.abort(); } catch { /* Transaction may already be inactive. */ }
		await completed.catch(() => {});
		throw error;
	}
}

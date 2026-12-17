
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
	if (!Array.isArray(events)) {
		throw new Error("Change Set events must be an array.");
	}
	if (events.length === 0 && options.allowEmpty !== true) {
		return null;
	}

	const supportedEntityTypes = new Set(["project", "folder", "memory"]);
	const supportedActions = new Set(["created", "updated", "moved", "deleted", "restored"]);

	for (const event of events) {
		if (
			!supportedEntityTypes.has(event.entityType) ||
			typeof event.entityId !== "string" ||
			!event.entityId ||
			!supportedActions.has(event.action)
		) {
			throw new Error("Every Change Event requires a supported entityType, entityId and action.");
		}

		for (const [stateName, state] of [["before", event.before], ["after", event.after]]) {
			if (
				state !== null &&
				state !== undefined &&
				(typeof state !== "object" || Array.isArray(state) || state.id !== event.entityId)
			) {
				throw new Error(`Change Event ${stateName}-state must be an entity object with the matching ID, or null.`);
			}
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
		provider: options.provider ? cloneData(options.provider) : null,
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
 * Records a provider Pull as a new history boundary.
 * The Change Set captures the entity-level differences, while a full
 * checkpoint at the same version starts a new reconstruction segment.
 */
export async function appendWorkspaceReplacementChangeSet(transaction, events, provider) {
	const providerInfo = {
		id: String(provider?.id || "unknown-provider"),
		name: String(provider?.name || "Unknown Provider"),
		version: String(provider?.version || "unknown"),
	};
	const changeSet = await appendChangeSet(transaction, events, {
		description: `Pulled workspace from ${providerInfo.name} (${providerInfo.version})`,
		reason: "provider_pull",
		provider: providerInfo,
		allowEmpty: true,
	});
	const state = await getWorkspaceState(transaction);
	await requestToPromise(
		transaction.objectStore(STORES.ENTITY_SNAPSHOTS).put(
			createWorkspaceSnapshot(changeSet.globalVersion, state, "provider_pull_boundary")
		)
	);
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

		const changeSetById = new Map(
			versionsToReplay.map((changeSet) => [changeSet.id, changeSet])
		);
		const replayEvents = events
			.filter((event) => {
				const eventVersion = event.globalVersion;
				return eventVersion > checkpointVersion && eventVersion <= targetVersion;
			})
			.sort((a, b) =>
				a.globalVersion - b.globalVersion ||
				a.sequence - b.sequence
			);

		const eventsByChangeSet = new Map();
		for (const event of replayEvents) {
			const changeSet = changeSetById.get(event.changeSetId);
			if (!changeSet) {
				throw new Error("History contains an event that is not attached to a valid Change Set.");
			}
			const version = changeSet.globalVersion ?? changeSet.versionNumber;
			if (event.globalVersion !== version) {
				throw new Error(`History contains an event with an invalid version in Change Set #${version}.`);
			}
			if (!eventsByChangeSet.has(changeSet.id)) {
				eventsByChangeSet.set(changeSet.id, []);
			}
			eventsByChangeSet.get(changeSet.id).push(event);
		}

		for (const changeSet of versionsToReplay) {
			const setEvents = eventsByChangeSet.get(changeSet.id) || [];
			if (!Number.isInteger(changeSet.eventCount) || setEvents.length !== changeSet.eventCount) {
				throw new Error(`History is incomplete for Change Set ${changeSet.id}.`);
			}
			setEvents.sort((a, b) => a.sequence - b.sequence);
			for (let index = 0; index < setEvents.length; index += 1) {
				if (setEvents[index].sequence !== index + 1) {
					throw new Error(`History has a missing or duplicate event sequence in Change Set #${changeSet.globalVersion ?? changeSet.versionNumber}.`);
				}
			}
		}

		const state = cloneData(checkpoint.snapshot);
		validateWorkspaceState(state);
		const collectionByEntityType = {
			project: "projects",
			folder: "folders",
			memory: "memories",
		};

		for (const event of replayEvents) {
			const collectionName = collectionByEntityType[event.entityType];
			if (!collectionName || !Array.isArray(state[collectionName]) || !event.entityId) {
				throw new Error(`Unsupported or invalid entity type in history: ${event.entityType}.`);
			}

			const collection = state[collectionName];
			const existingIndex = collection.findIndex((item) => item.id === event.entityId);
			const current = existingIndex === -1 ? null : collection[existingIndex];
			const before = event.before ?? null;
			const after = event.after ?? null;

			if (!areRecordsEqual(current, before)) {
				throw new Error(`History state mismatch for ${event.entityType} "${event.entityId}" at version #${event.globalVersion}.`);
			}

			if (after === null) {
				if (existingIndex !== -1) collection.splice(existingIndex, 1);
				continue;
			}

			if (typeof after !== "object" || Array.isArray(after) || after.id !== event.entityId) {
				throw new Error(`Invalid after-state for entity ${event.entityId}.`);
			}

			if (existingIndex === -1) collection.push(cloneData(after));
			else collection[existingIndex] = cloneData(after);
		}

		validateWorkspaceState(state);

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

function validateWorkspaceState(state) {
	if (
		!state ||
		typeof state !== "object" ||
		!Array.isArray(state.projects) ||
		!Array.isArray(state.folders) ||
		!Array.isArray(state.memories)
	) {
		throw new Error("Workspace snapshot is malformed or incomplete.");
	}

	for (const [collectionName, records] of Object.entries({
		projects: state.projects,
		folders: state.folders,
		memories: state.memories,
	})) {
		const ids = new Set();
		for (const record of records) {
			if (!record || typeof record !== "object" || Array.isArray(record) || typeof record.id !== "string" || !record.id || ids.has(record.id)) {
				throw new Error(`Workspace snapshot contains an invalid or duplicate ID in ${collectionName}.`);
			}
			ids.add(record.id);
		}
	}

	const relationshipError = validateWorkspaceRelationships(state);
	if (relationshipError) throw new Error(`Workspace snapshot is inconsistent: ${relationshipError}`);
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

	// Read the selected version first. Its reconstructed state supplies any
	// parent Project or Folder that must be brought back with a restored child.
	const database = await openMemoryDatabase();
	const readTransaction = database.transaction(
		[STORES.CHANGE_SETS, STORES.CHANGE_EVENTS],
		"readonly"
	);
	const readCompleted = transactionToPromise(readTransaction);
	let changeSet;
	let events;

	try {
		[changeSet, events] = await Promise.all([
			requestToPromise(readTransaction.objectStore(STORES.CHANGE_SETS).get(changeSetId)),
			requestToPromise(readTransaction.objectStore(STORES.CHANGE_EVENTS).index("changeSetId").getAll(changeSetId)),
		]);
		await readCompleted;
	} catch (error) {
		await readCompleted.catch(() => {});
		throw error;
	}

	if (!changeSet) throw new Error("The selected Change Set no longer exists.");
	events.sort((a, b) => a.sequence - b.sequence);
	if (
		!events.length ||
		!Number.isInteger(changeSet.eventCount) ||
		events.length !== changeSet.eventCount
	) {
		throw new Error("This Change Set has incomplete event data and cannot be restored safely.");
	}

	const selectedVersion = changeSet.globalVersion ?? changeSet.versionNumber;
	for (let index = 0; index < events.length; index += 1) {
		if (
			events[index].sequence !== index + 1 ||
			events[index].changeSetId !== changeSet.id ||
			events[index].globalVersion !== selectedVersion
		) {
			throw new Error("This Change Set contains invalid or inconsistent event ordering.");
		}
	}

	const historical = await reconstructWorkspaceAtVersion(selectedVersion);
	const historicalState = historical.state;

	const transaction = database.transaction(HISTORY_TRANSACTION_STORES, "readwrite");
	const completed = transactionToPromise(transaction);

	try {
		const changeSetStore = transaction.objectStore(STORES.CHANGE_SETS);
		const eventStore = transaction.objectStore(STORES.CHANGE_EVENTS);
		const projectStore = transaction.objectStore(STORES.PROJECTS);
		const folderStore = transaction.objectStore(STORES.FOLDERS);
		const memoryStore = transaction.objectStore(STORES.MEMORIES);
		const [latestChangeSet, latestEvents, projects, folders, memories] = await Promise.all([
			requestToPromise(changeSetStore.get(changeSetId)),
			requestToPromise(eventStore.index("changeSetId").getAll(changeSetId)),
			requestToPromise(projectStore.getAll()),
			requestToPromise(folderStore.getAll()),
			requestToPromise(memoryStore.getAll()),
		]);

		if (!latestChangeSet || latestChangeSet.globalVersion !== changeSet.globalVersion) {
			throw new Error("The selected Change Set changed while Restore was preparing. Please try again.");
		}
		latestEvents.sort((a, b) => a.sequence - b.sequence);
		if (
			latestEvents.length !== events.length ||
			latestEvents.some((event, index) =>
				event.id !== events[index].id ||
				event.sequence !== events[index].sequence
			)
		) {
			throw new Error("The selected Change Set changed while Restore was preparing. Please try again.");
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

		// Use the final after-state for each entity in the selected Change Set.
		const finalEventByEntity = new Map();
		for (const event of latestEvents) {
			const key = `${event.entityType}:${event.entityId}`;
			finalEventByEntity.set(key, event);
		}

		for (const event of finalEventByEntity.values()) {
			const collectionName = collectionByEntityType[event.entityType];
			if (!collectionName || !event.entityId) {
				conflicts.push({
					entityType: event.entityType,
					entityId: event.entityId,
					name: event.entityId || "Unknown entity",
					reason: "Unsupported entity type or missing entity ID.",
				});
				continue;
			}

			const collection = workingState[collectionName];
			const index = collection.findIndex((item) => item.id === event.entityId);
			const current = index === -1 ? null : collection[index];
			const desired = event.after ?? null;

			if (
				desired !== null &&
				(typeof desired !== "object" || Array.isArray(desired) || desired.id !== event.entityId)
			) {
				conflicts.push({
					entityType: event.entityType,
					entityId: event.entityId,
					name: event.entityId,
					reason: "The recorded version contains an invalid entity state.",
				});
				continue;
			}

			if (areRecordsEqual(current, desired)) continue;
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

		// Restoring a Memory or Folder also requires its parent records.
		// Bring back only missing dependencies from the selected historical
		// version; unrelated current records and newer parent edits are kept.
		const addDependency = (entityType, desired) => {
			const collectionName = collectionByEntityType[entityType];
			if (!collectionName || !desired?.id) return false;
			const collection = workingState[collectionName];
			const index = collection.findIndex((item) => item.id === desired.id);
			const current = index === -1 ? null : collection[index];
			if (areRecordsEqual(current, desired)) return true;
			if (index !== -1) collection.splice(index, 1);
			collection.push(cloneData(desired));
			restoredEvents.push(createChangeEvent({
				entityType,
				entityId: desired.id,
				action: current ? "updated" : "created",
				projectId: desired.projectId || (entityType === "project" ? desired.id : null),
				before: current,
				after: desired,
				relatedEntities: [],
			}));
			return true;
		};

		const ensureProject = (projectId) => {
			if (!projectId) return false;
			if (workingState.projects.some((item) => item.id === projectId)) return true;
			const historicalProject = historicalState.projects.find((item) => item.id === projectId);
			return historicalProject ? addDependency("project", historicalProject) : false;
		};

		const ensureFolder = (folderId, projectId) => {
			if (!folderId) return true;
			const currentFolder = workingState.folders.find((item) => item.id === folderId);
			if (currentFolder && currentFolder.projectId === projectId) return true;
			const historicalFolder = historicalState.folders.find((item) =>
				item.id === folderId && item.projectId === projectId
			);
			return historicalFolder ? addDependency("folder", historicalFolder) : false;
		};

		for (const event of restoredEvents.slice()) {
			if (!event.after) continue;
			if (event.entityType === "folder") {
				if (!ensureProject(event.after.projectId)) {
					conflicts.push({
						entityType: "folder",
						entityId: event.entityId,
						name: event.after.name || event.entityId,
						reason: "The Folder's parent Project is unavailable in the selected historical version.",
					});
				}
			} else if (event.entityType === "memory") {
				if (!ensureProject(event.after.projectId)) {
					conflicts.push({
						entityType: "memory",
						entityId: event.entityId,
						name: event.after.title || event.entityId,
						reason: "The Memory's parent Project is unavailable in the selected historical version.",
					});
					continue;
				}
				if (!ensureFolder(event.after.folderId, event.after.projectId)) {
					conflicts.push({
						entityType: "memory",
						entityId: event.entityId,
						name: event.after.title || event.entityId,
						reason: "The Memory's parent Folder is unavailable in the selected historical version.",
					});
				}
			}
		}

		if (conflicts.length) {
			const error = new Error("Restore stopped because one or more required parent records could not be recovered.");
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

		if (restoredEvents.length === 0) {
			await completed;
			return {
				originalChangeSetId: changeSetId,
				changeSet: null,
				restoredEventCount: 0,
				alreadyRestored: true,
			};
		}

		for (const event of restoredEvents) {
			const store = storeByEntityType[event.entityType];
			if (event.after === null) {
				await requestToPromise(store.delete(event.entityId));
			} else {
				await requestToPromise(store.put(cloneData(event.after)));
			}
		}

		const restoredChangeSet = await appendChangeSet(
			transaction,
			restoredEvents,
			{
				description: `Restored workspace state from Change Set #${selectedVersion}`,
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

/**
 * Restores the complete workspace to a reconstructed historical version.
 * Unlike restoring a Change Set, this replaces all active Projects, Folders,
 * and Memories with the exact state captured by the selected version.
 * The restoration itself is recorded as a new Change Set.
 */
export async function restoreWorkspaceVersion(targetVersion) {
	const reconstructed = await reconstructWorkspaceAtVersion(targetVersion);
	const desiredState = cloneData(reconstructed.state);
	validateWorkspaceState(desiredState);

	const database = await openMemoryDatabase();
	const transaction = database.transaction(
		HISTORY_TRANSACTION_STORES,
		"readwrite"
	);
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
		const currentState = {
			projects: cloneData(currentProjects),
			folders: cloneData(currentFolders),
			memories: cloneData(currentMemories),
		};
		const restoredEvents = [];
		const collections = [
			{ entityType: "project", name: "projects" },
			{ entityType: "folder", name: "folders" },
			{ entityType: "memory", name: "memories" },
		];

		for (const { entityType, name } of collections) {
			const beforeById = new Map(currentState[name].map((item) => [item.id, item]));
			const afterById = new Map(desiredState[name].map((item) => [item.id, item]));
			const ids = new Set([...beforeById.keys(), ...afterById.keys()]);

			for (const id of ids) {
				const before = beforeById.get(id) ?? null;
				const after = afterById.get(id) ?? null;
				if (areRecordsEqual(before, after)) continue;

				restoredEvents.push(createChangeEvent({
					entityType,
					entityId: id,
					action: after === null
						? "deleted"
						: before === null
							? "created"
							: entityType === "memory" &&
								(before.folderId || "") !== (after.folderId || "")
								? "moved"
								: "updated",
					projectId: after?.projectId || before?.projectId || null,
					before,
					after,
				}));
			}
		}

		if (restoredEvents.length === 0) {
			await completed;
			return {
				targetVersion,
				changeSet: null,
				restoredEventCount: 0,
				alreadyRestored: true,
			};
		}

		validateWorkspaceState(desiredState);

		await Promise.all([
			requestToPromise(projectStore.clear()),
			requestToPromise(folderStore.clear()),
			requestToPromise(memoryStore.clear()),
		]);
		await Promise.all([
			...desiredState.projects.map((item) => requestToPromise(projectStore.put(cloneData(item)))),
			...desiredState.folders.map((item) => requestToPromise(folderStore.put(cloneData(item)))),
			...desiredState.memories.map((item) => requestToPromise(memoryStore.put(cloneData(item)))),
		]);

		const restoredChangeSet = await appendChangeSet(
			transaction,
			restoredEvents,
			{
				description: `Restored entire workspace to Version #${targetVersion}`,
				reason: "restore_version",
			}
		);

		await completed;
		return {
			targetVersion,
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

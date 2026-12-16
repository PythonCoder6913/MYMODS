
import {
	openMemoryDatabase,
	requestToPromise,
	transactionToPromise,
	STORES,
} from "./memoryDatabase";

import {
	initializeGlobalHistory,
	appendChangeSet,
	createChangeEvent,
} from "./versionRepository";

const RECOVERY_TRANSACTION_STORES = [
	STORES.PROJECTS,
	STORES.FOLDERS,
	STORES.MEMORIES,
	STORES.ENTITY_SNAPSHOTS,
	STORES.CHANGE_SETS,
	STORES.CHANGE_EVENTS,
	STORES.APP_META,
	STORES.DELETED_PROJECTS,
];

async function runTransaction(callback) {
	const database = await openMemoryDatabase();

	const transaction = database.transaction(
		RECOVERY_TRANSACTION_STORES,
		"readwrite"
	);

	const completed = transactionToPromise(transaction);

	try {
		const result = await callback(transaction);
		await completed;
		return result;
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

function validateArchive(archive) {
	if (
		!archive ||
		!archive.project ||
		!Array.isArray(archive.folders) ||
		!Array.isArray(archive.memories)
	) {
		throw new Error("Deleted Project archive is invalid.");
	}

	if (archive.project.id !== archive.projectId) {
		throw new Error("Archived Project ID does not match.");
	}
}

function assertUniqueIds(records, entityName) {
	const ids = new Set();

	for (const record of records) {
		if (!record.id || ids.has(record.id)) {
			throw new Error(
				`Archive contains an invalid or duplicate ${entityName} ID.`
			);
		}

		ids.add(record.id);
	}
}

async function assertNoConflicts(transaction, archive) {
	const projectStore = transaction.objectStore(STORES.PROJECTS);
	const folderStore = transaction.objectStore(STORES.FOLDERS);
	const memoryStore = transaction.objectStore(STORES.MEMORIES);

	const projectId = archive.projectId;

	const existingProject = await requestToPromise(
		projectStore.get(projectId)
	);

	if (existingProject) {
		throw new Error(
			"A Project with this ID already exists. Recovery cancelled."
		);
	}

	assertUniqueIds(archive.folders, "Folder");
	assertUniqueIds(archive.memories, "Memory");

	const existingFolders = await Promise.all(
		archive.folders.map((folder) =>
			requestToPromise(folderStore.get(folder.id))
		)
	);

	if (existingFolders.some(Boolean)) {
		throw new Error(
			"One or more Folder IDs are already in use. Recovery cancelled."
		);
	}

	const existingMemories = await Promise.all(
		archive.memories.map((memory) =>
			requestToPromise(memoryStore.get(memory.id))
		)
	);

	if (existingMemories.some(Boolean)) {
		throw new Error(
			"One or more Memory IDs are already in use. Recovery cancelled."
		);
	}

	for (const folder of archive.folders) {
		if (folder.projectId !== projectId) {
			throw new Error(
				"Archived Folder belongs to an unexpected Project."
			);
		}
	}

	const folderIds = new Set(
		archive.folders.map((folder) => folder.id)
	);

	for (const memory of archive.memories) {
		if (memory.projectId !== projectId) {
			throw new Error(
				"Archived Memory belongs to an unexpected Project."
			);
		}

		if (
			memory.folderId &&
			!folderIds.has(memory.folderId)
		) {
			throw new Error(
				"Archived Memory references a missing Folder."
			);
		}
	}
}

export const recoveryRepository = {
	async getDeletedProjects() {
		const database = await openMemoryDatabase();

		const transaction = database.transaction(
			[STORES.DELETED_PROJECTS, STORES.PROJECTS],
			"readonly"
		);

		const completed = transactionToPromise(transaction);

		try {
			const [archives, activeProjects] = await Promise.all([
				requestToPromise(
					transaction.objectStore(STORES.DELETED_PROJECTS).getAll()
				),
				requestToPromise(
					transaction.objectStore(STORES.PROJECTS).getAll()
				),
			]);

			await completed;

			const activeProjectIds = new Set(activeProjects.map((project) => project.id));
			return archives
				.filter((archive) => !activeProjectIds.has(archive.projectId))
				.sort(
					(a, b) =>
						new Date(b.deletedAt).getTime() -
						new Date(a.deletedAt).getTime()
				);
		} catch (error) {
			await completed.catch(() => {});
			throw error;
		}
	},

	async getDeletedProjectDetail(projectId) {
		if (!projectId) {
			throw new Error("Project ID is required.");
		}

		const database = await openMemoryDatabase();

		const transaction = database.transaction(
			[STORES.DELETED_PROJECTS],
			"readonly"
		);

		const completed = transactionToPromise(transaction);

		try {
			const archive = await requestToPromise(
				transaction
					.objectStore(STORES.DELETED_PROJECTS)
					.get(projectId)
			);

			await completed;

			if (!archive) {
				return null;
			}

			validateArchive(archive);

			return archive;
		} catch (error) {
			await completed.catch(() => {});
			throw error;
		}
	},

	async restoreProject(projectId) {
		if (!projectId) {
			throw new Error("Project ID is required.");
		}

		await initializeGlobalHistory();

		return runTransaction(async (transaction) => {
			const archiveStore = transaction.objectStore(
				STORES.DELETED_PROJECTS
			);

			const archive = await requestToPromise(
				archiveStore.get(projectId)
			);

			if (!archive) {
				throw new Error(
					"Deleted Project archive not found."
				);
			}

			validateArchive(archive);

			await assertNoConflicts(transaction, archive);

			const projectStore = transaction.objectStore(
				STORES.PROJECTS
			);

			const folderStore = transaction.objectStore(
				STORES.FOLDERS
			);

			const memoryStore = transaction.objectStore(
				STORES.MEMORIES
			);

			await requestToPromise(
				projectStore.add(archive.project)
			);

			for (const folder of archive.folders) {
				await requestToPromise(
					folderStore.add(folder)
				);
			}

			for (const memory of archive.memories) {
				await requestToPromise(
					memoryStore.add(memory)
				);
			}

			const events = [
				createChangeEvent({
					entityType: "project",
					entityId: projectId,
					action: "restored",
					projectId,
					before: null,
					after: archive.project,
				}),
			];

			for (const folder of archive.folders) {
				events.push(
					createChangeEvent({
						entityType: "folder",
						entityId: folder.id,
						action: "restored",
						projectId,
						before: null,
						after: folder,
						relatedEntities: [
							{
								entityType: "project",
								entityId: projectId,
							},
						],
					})
				);
			}

			for (const memory of archive.memories) {
				events.push(
					createChangeEvent({
						entityType: "memory",
						entityId: memory.id,
						action: "restored",
						projectId,
						before: null,
						after: memory,
						relatedEntities: [
							{
								entityType: "project",
								entityId: projectId,
							},
							...(memory.folderId
								? [
									{
										entityType: "folder",
										entityId: memory.folderId,
									},
								]
								: []),
						],
					})
				);
			}

			const changeSet = await appendChangeSet(
				transaction,
				events,
				{
					projectId,
					description: `Restored project "${archive.project.name}"`,
					reason: "project_restoration",
				}
			);

			await requestToPromise(
				archiveStore.delete(projectId)
			);

			return {
				project: archive.project,
				folderCount: archive.folders.length,
				memoryCount: archive.memories.length,
				changeSetId: changeSet.id,
				globalVersion: changeSet.globalVersion,
			};
		});
	},
};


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

const PROJECT_TRANSACTION_STORES = [
	STORES.PROJECTS,
	STORES.FOLDERS,
	STORES.MEMORIES,
	STORES.ENTITY_SNAPSHOTS,
	STORES.CHANGE_SETS,
	STORES.CHANGE_EVENTS,
	STORES.APP_META,
	STORES.DELETED_PROJECTS,
];

async function runTransaction(storeNames, mode, callback) {
	const database = await openMemoryDatabase();
	const transaction = database.transaction(storeNames, mode);
	const completed = transactionToPromise(transaction);

	try {
		const result = await callback(transaction);
		await completed;
		if (mode === "readwrite" && typeof window !== "undefined") {
			window.dispatchEvent(new Event("pmm:workspace-changed"));
		}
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

export const projectRepository = {
	async getAll() {
		return runTransaction(
			[STORES.PROJECTS],
			"readonly",
			async (transaction) => {
				return requestToPromise(
					transaction.objectStore(STORES.PROJECTS).getAll()
				);
			}
		);
	},

	async getTotalMemories() {
		return runTransaction(
			[STORES.MEMORIES],
			"readonly",
			async (transaction) => {
				return requestToPromise(
					transaction.objectStore(STORES.MEMORIES).count()
				);
			}
		);
	},

	async create(data) {
		await initializeGlobalHistory();

		const name = String(data.name || "").trim();
		const description = String(data.description ?? "").trim();

		if (!name) {
			throw new Error("Project name is required.");
		}

		const now = new Date().toISOString();

		const project = {
			id: crypto.randomUUID(),
			name,
			description,
			createdAt: now,
			updatedAt: now,
		};

		await runTransaction(
			PROJECT_TRANSACTION_STORES,
			"readwrite",
			async (transaction) => {
				await requestToPromise(
					transaction.objectStore(STORES.PROJECTS).add(project)
				);

				await appendChangeSet(
					transaction,
					[
						createChangeEvent({
							entityType: "project",
							entityId: project.id,
							action: "created",
							projectId: project.id,
							before: null,
							after: project,
						}),
					],
					{
						projectId: project.id,
						description: `Created project "${project.name}"`,
					}
				);
			}
		);

		return project;
	},

	async update(projectId, data) {
		await initializeGlobalHistory();

		return runTransaction(
			PROJECT_TRANSACTION_STORES,
			"readwrite",
			async (transaction) => {
				const store = transaction.objectStore(STORES.PROJECTS);

				const existing = await requestToPromise(
					store.get(projectId)
				);

				if (!existing) {
					throw new Error("Project not found.");
				}

				const name = String(
					data.name ?? existing.name ?? ""
				).trim();

				const description = String(
					data.description ?? existing.description ?? ""
				).trim();

				if (!name) {
					throw new Error("Project name is required.");
				}

				const updated = {
					...existing,
					name,
					description,
					updatedAt: new Date().toISOString(),
				};

				if (
					existing.name === updated.name &&
					(existing.description || "") === updated.description
				) {
					return existing;
				}

				await requestToPromise(store.put(updated));

				await appendChangeSet(
					transaction,
					[
						createChangeEvent({
							entityType: "project",
							entityId: projectId,
							action: "updated",
							projectId,
							before: existing,
							after: updated,
						}),
					],
					{
						projectId,
						description: `Updated project "${updated.name}"`,
					}
				);

				return updated;
			}
		);
	},

	async delete(projectId) {
		await initializeGlobalHistory();

		return runTransaction(
			PROJECT_TRANSACTION_STORES,
			"readwrite",
			async (transaction) => {
				const projectStore = transaction.objectStore(
					STORES.PROJECTS
				);

				const folderStore = transaction.objectStore(
					STORES.FOLDERS
				);

				const memoryStore = transaction.objectStore(
					STORES.MEMORIES
				);

				const deletedProjectStore = transaction.objectStore(
					STORES.DELETED_PROJECTS
				);

				const project = await requestToPromise(
					projectStore.get(projectId)
				);

				if (!project) {
					throw new Error("Project not found.");
				}

				const [folders, memories] = await Promise.all([
					requestToPromise(
						folderStore.index("projectId").getAll(projectId)
					),
					requestToPromise(
						memoryStore.index("projectId").getAll(projectId)
					),
				]);

				const events = [
					createChangeEvent({
						entityType: "project",
						entityId: projectId,
						action: "deleted",
						projectId,
						before: project,
						after: null,
					}),
				];

				for (const folder of folders) {
					events.push(
						createChangeEvent({
							entityType: "folder",
							entityId: folder.id,
							action: "deleted",
							projectId,
							before: folder,
							after: null,
							relatedEntities: [
								{
									entityType: "project",
									entityId: projectId,
								},
							],
						})
					);
				}

				for (const memory of memories) {
					events.push(
						createChangeEvent({
							entityType: "memory",
							entityId: memory.id,
							action: "deleted",
							projectId,
							before: memory,
							after: null,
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

				const deletedAt = new Date().toISOString();
				const deletedProjectId = crypto.randomUUID();

				// Archive the original data before removing it.
				// The deletion Change Set ID is attached afterward.
				await requestToPromise(
					deletedProjectStore.put({
						id: deletedProjectId,
						projectId,
						project,
						folders,
						memories,
						deletedAt,
						deletionChangeSetId: null,
					})
				);

				// Remove active workspace data first.
				await Promise.all([
					...folders.map((folder) =>
						requestToPromise(folderStore.delete(folder.id))
					),
					...memories.map((memory) =>
						requestToPromise(memoryStore.delete(memory.id))
					),
				]);

				await requestToPromise(projectStore.delete(projectId));

				// Append history after deletion so a checkpoint
				// captures the post-deletion workspace state.
				const changeSet = await appendChangeSet(
					transaction,
					events,
					{
						projectId,
						description: `Deleted project "${project.name}"`,
						reason: "project_deletion",
					}
				);

				await requestToPromise(
					deletedProjectStore.put({
						id: deletedProjectId,
						projectId,
						project,
						folders,
						memories,
						deletedAt,
						deletionChangeSetId: changeSet.id,
					})
				);

				return {
					project,
					folders,
					memories,
					deletionChangeSetId: changeSet.id,
				};
			}
		);
	},
};

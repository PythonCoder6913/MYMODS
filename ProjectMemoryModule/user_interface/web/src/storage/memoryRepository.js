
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

const HISTORY_TRANSACTION_STORES = [
	STORES.PROJECTS,
	STORES.FOLDERS,
	STORES.MEMORIES,
	STORES.ENTITY_SNAPSHOTS,
	STORES.CHANGE_SETS,
	STORES.CHANGE_EVENTS,
	STORES.APP_META,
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

async function validateProject(transaction, projectId) {
	if (!projectId) {
		throw new Error("Project ID is required.");
	}

	const project = await requestToPromise(
		transaction.objectStore(STORES.PROJECTS).get(projectId)
	);

	if (!project) {
		throw new Error("Project not found.");
	}

	return project;
}

function folderRelation(folderId) {
	return folderId
		? [
			{
				entityType: "folder",
				entityId: folderId,
			},
		]
		: [];
}

export const memoryRepository = {
	// PROJECT FOLDERS

	async getAllFolders(projectId) {
		if (!projectId) return [];

		return runTransaction(
			[STORES.FOLDERS],
			"readonly",
			async (transaction) => {
				return requestToPromise(
					transaction
						.objectStore(STORES.FOLDERS)
						.index("projectId")
						.getAll(projectId)
				);
			}
		);
	},

	async createFolder(projectId, name, parentId = "") {
		await initializeGlobalHistory();

		const trimmedName = String(name || "").trim();

		if (!trimmedName) {
			throw new Error("Folder name cannot be empty.");
		}

		const now = new Date().toISOString();

		const folder = {
			id: crypto.randomUUID(),
			projectId,
			name: trimmedName,
			parentId: parentId || "",
			createdAt: now,
			updatedAt: now,
		};

		await runTransaction(
			HISTORY_TRANSACTION_STORES,
			"readwrite",
			async (transaction) => {
				await validateProject(transaction, projectId);

				if (folder.parentId) {
					const parent = await requestToPromise(transaction.objectStore(STORES.FOLDERS).get(folder.parentId));
					if (!parent || parent.projectId !== projectId) throw new Error("Parent folder not found in this project.");
				}

				await requestToPromise(
					transaction.objectStore(STORES.FOLDERS).add(folder)
				);

				await appendChangeSet(
					transaction,
					[
						createChangeEvent({
							entityType: "folder",
							entityId: folder.id,
							action: "created",
							projectId,
							before: null,
							after: folder,
							relatedEntities: [
								{
									entityType: "project",
									entityId: projectId,
								},
							],
						}),
					],
					{
						projectId,
						description: `Created folder "${folder.name}"`,
					}
				);
			}
		);

		return folder;
	},

	async renameFolder(projectId, id, name) {
		await initializeGlobalHistory();

		const trimmedName = String(name || "").trim();

		if (!trimmedName) {
			throw new Error("Folder name cannot be empty.");
		}

		return runTransaction(
			HISTORY_TRANSACTION_STORES,
			"readwrite",
			async (transaction) => {
				const store = transaction.objectStore(STORES.FOLDERS);
				const folder = await requestToPromise(store.get(id));

				if (!folder || folder.projectId !== projectId) {
					throw new Error("Folder not found in this project.");
				}

				if (folder.name === trimmedName) {
					return folder;
				}

				const updated = {
					...folder,
					name: trimmedName,
					updatedAt: new Date().toISOString(),
				};

				await requestToPromise(store.put(updated));

				await appendChangeSet(
					transaction,
					[
						createChangeEvent({
							entityType: "folder",
							entityId: id,
							action: "updated",
							projectId,
							before: folder,
							after: updated,
						}),
					],
					{
						projectId,
						description: `Renamed folder "${folder.name}"`,
					}
				);

				return updated;
			}
		);
	},

	async deleteFolder(projectId, id) {
		await initializeGlobalHistory();
		return runTransaction(HISTORY_TRANSACTION_STORES, "readwrite", async (transaction) => {
			const folderStore = transaction.objectStore(STORES.FOLDERS);
			const memoryStore = transaction.objectStore(STORES.MEMORIES);
			const folder = await requestToPromise(folderStore.get(id));
			if (!folder || folder.projectId !== projectId) throw new Error("Folder not found in this project.");
			const allFolders = await requestToPromise(folderStore.index("projectId").getAll(projectId));
			const allMemories = await requestToPromise(memoryStore.index("projectId").getAll(projectId));
			const events = [];
			const now = new Date().toISOString();
			for (const child of allFolders.filter((item) => item.parentId === id)) {
				const updated = { ...child, parentId: folder.parentId || "", updatedAt: now };
				await requestToPromise(folderStore.put(updated));
				events.push(createChangeEvent({ entityType:"folder", entityId:child.id, action:"moved", projectId, before:child, after:updated, relatedEntities:folderRelation(id) }));
			}
			for (const memory of allMemories.filter((item) => item.folderId === id)) {
				const updated = { ...memory, folderId:"", updatedAt:now };
				await requestToPromise(memoryStore.put(updated));
				events.push(createChangeEvent({ entityType:"memory", entityId:memory.id, action:"moved", projectId, before:memory, after:updated, relatedEntities:folderRelation(id) }));
			}
			await requestToPromise(folderStore.delete(id));
			events.push(createChangeEvent({ entityType:"folder", entityId:id, action:"deleted", projectId, before:folder, after:null }));
			await appendChangeSet(transaction, events, { projectId, description:`Deleted folder "${folder.name}"` });
		});
	},

	// PROJECT MEMORIES

	async getAllMemories(projectId) {
		if (!projectId) return [];

		return runTransaction(
			[STORES.MEMORIES],
			"readonly",
			async (transaction) => {
				return requestToPromise(
					transaction
						.objectStore(STORES.MEMORIES)
						.index("projectId")
						.getAll(projectId)
				);
			}
		);
	},

	async createMemory(projectId, data) {
		await initializeGlobalHistory();

		const title = String(data.title || "").trim();
		const description = String(data.description ?? "").trim();
		const content = String(data.content ?? "");
		const folderId = data.folderId || "";

		if (!title) {
			throw new Error("Memory title is required.");
		}

		const now = new Date().toISOString();

		const memory = {
			id: crypto.randomUUID(),
			projectId,
			title,
			description,
			content,
			folderId,
			createdAt: now,
			updatedAt: now,
		};

		await runTransaction(
			HISTORY_TRANSACTION_STORES,
			"readwrite",
			async (transaction) => {
				await validateProject(transaction, projectId);

				if (folderId) {
					const folder = await requestToPromise(
						transaction.objectStore(STORES.FOLDERS).get(folderId)
					);

					if (!folder || folder.projectId !== projectId) {
						throw new Error("Target folder not found in this project.");
					}
				}

				await requestToPromise(
					transaction.objectStore(STORES.MEMORIES).add(memory)
				);

				await appendChangeSet(
					transaction,
					[
						createChangeEvent({
							entityType: "memory",
							entityId: memory.id,
							action: "created",
							projectId,
							before: null,
							after: memory,
							relatedEntities: folderRelation(folderId),
						}),
					],
					{
						projectId,
						description: `Created memory "${memory.title}"`,
					}
				);
			}
		);

		return memory;
	},

	async updateMemory(projectId, id, data) {
		await initializeGlobalHistory();

		return runTransaction(
			HISTORY_TRANSACTION_STORES,
			"readwrite",
			async (transaction) => {
				const store = transaction.objectStore(STORES.MEMORIES);
				const existing = await requestToPromise(store.get(id));

				if (!existing || existing.projectId !== projectId) {
					throw new Error("Memory not found in this project.");
				}

				const title = String(
					data.title ?? existing.title ?? ""
				).trim();

				const description = String(
					data.description ?? existing.description ?? ""
				).trim();

				const content = String(
					data.content ?? existing.content ?? ""
				);

				const folderId =
					data.folderId !== undefined
						? data.folderId || ""
						: existing.folderId || "";

				if (!title) {
					throw new Error("Memory title is required.");
				}

				if (folderId) {
					const folder = await requestToPromise(
						transaction.objectStore(STORES.FOLDERS).get(folderId)
					);

					if (!folder || folder.projectId !== projectId) {
						throw new Error("Target folder not found in this project.");
					}
				}

				const changed =
					title !== existing.title ||
					description !== (existing.description || "") ||
					content !== (existing.content || "") ||
					folderId !== (existing.folderId || "");

				if (!changed) {
					return existing;
				}

				const updated = {
					...existing,
					title,
					description,
					content,
					folderId,
					updatedAt: new Date().toISOString(),
				};

				await requestToPromise(store.put(updated));

				const moved = folderId !== (existing.folderId || "");

				const relatedEntities = [
					...folderRelation(existing.folderId),
					...folderRelation(folderId),
				];

				await appendChangeSet(
					transaction,
					[
						createChangeEvent({
							entityType: "memory",
							entityId: id,
							action: moved ? "moved" : "updated",
							projectId,
							before: existing,
							after: updated,
							relatedEntities,
						}),
					],
					{
						projectId,
						description: moved
							? `Moved memory "${updated.title}"`
							: `Updated memory "${updated.title}"`,
					}
				);

				return updated;
			}
		);
	},

	async deleteMemory(projectId, id) {
		await initializeGlobalHistory();

		return runTransaction(
			HISTORY_TRANSACTION_STORES,
			"readwrite",
			async (transaction) => {
				const store = transaction.objectStore(STORES.MEMORIES);
				const memory = await requestToPromise(store.get(id));

				if (!memory || memory.projectId !== projectId) {
					throw new Error("Memory not found in this project.");
				}

				await requestToPromise(store.delete(id));

				await appendChangeSet(
					transaction,
					[
						createChangeEvent({
							entityType: "memory",
							entityId: id,
							action: "deleted",
							projectId,
							before: memory,
							after: null,
							relatedEntities: folderRelation(memory.folderId),
						}),
					],
					{
						projectId,
						description: `Deleted memory "${memory.title}"`,
					}
				);
			}
		);
	},
};

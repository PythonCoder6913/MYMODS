
import {
  openMemoryDatabase,
  requestToPromise,
  transactionToPromise,
  STORES,
} from "./memoryDatabase";

async function runTransaction(storeNames, mode, callback) {
  const database = await openMemoryDatabase();
  const transaction = database.transaction(storeNames, mode);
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

  async createFolder(projectId, name) {
    const trimmedName = name.trim();

    if (!trimmedName) {
      throw new Error("Folder name cannot be empty.");
    }

    const folder = {
      id: crypto.randomUUID(),
      projectId,
      name: trimmedName,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await runTransaction(
      [STORES.PROJECTS, STORES.FOLDERS],
      "readwrite",
      async (transaction) => {
        await validateProject(transaction, projectId);

        await requestToPromise(
          transaction.objectStore(STORES.FOLDERS).add(folder)
        );
      }
    );

    return folder;
  },

  async renameFolder(projectId, id, name) {
    const trimmedName = name.trim();

    if (!trimmedName) {
      throw new Error("Folder name cannot be empty.");
    }

    return runTransaction(
      [STORES.FOLDERS],
      "readwrite",
      async (transaction) => {
        const store = transaction.objectStore(STORES.FOLDERS);
        const folder = await requestToPromise(store.get(id));

        if (!folder || folder.projectId !== projectId) {
          throw new Error("Folder not found in this project.");
        }

        const updated = {
          ...folder,
          name: trimmedName,
          updatedAt: new Date().toISOString(),
        };

        await requestToPromise(store.put(updated));
        return updated;
      }
    );
  },

  async deleteFolder(projectId, id) {
    return runTransaction(
      [STORES.FOLDERS, STORES.MEMORIES],
      "readwrite",
      async (transaction) => {
        const folderStore = transaction.objectStore(STORES.FOLDERS);
        const memoryStore = transaction.objectStore(STORES.MEMORIES);

        const folder = await requestToPromise(folderStore.get(id));

        if (!folder || folder.projectId !== projectId) {
          throw new Error("Folder not found in this project.");
        }

        const memories = await requestToPromise(
          memoryStore.index("folderId").getAll(id)
        );

        for (const memory of memories) {
          if (memory.projectId !== projectId) continue;

          await requestToPromise(
            memoryStore.put({
              ...memory,
              folderId: "",
              updatedAt: new Date().toISOString(),
            })
          );
        }

        await requestToPromise(folderStore.delete(id));
      }
    );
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
    const title = String(data.title || "").trim();
    const content = String(data.content ?? "").trim();

    if (!title) {
      throw new Error("Memory title is required.");
    }

    const memory = {
      id: crypto.randomUUID(),
      projectId,
      title,
      content,
      folderId: data.folderId || "",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await runTransaction(
      [STORES.PROJECTS, STORES.FOLDERS, STORES.MEMORIES],
      "readwrite",
      async (transaction) => {
        await validateProject(transaction, projectId);

        if (memory.folderId) {
          const folder = await requestToPromise(
            transaction.objectStore(STORES.FOLDERS).get(memory.folderId)
          );

          if (!folder || folder.projectId !== projectId) {
            throw new Error("Target folder not found in this project.");
          }
        }

        await requestToPromise(
          transaction.objectStore(STORES.MEMORIES).add(memory)
        );
      }
    );

    return memory;
  },

  async updateMemory(projectId, id, data) {
    return runTransaction(
      [STORES.FOLDERS, STORES.MEMORIES],
      "readwrite",
      async (transaction) => {
        const store = transaction.objectStore(STORES.MEMORIES);
        const existing = await requestToPromise(store.get(id));

        if (!existing || existing.projectId !== projectId) {
          throw new Error("Memory not found in this project.");
        }

        const title = String(data.title || "").trim();
        const content = String(data.content ?? "").trim();
        const folderId = data.folderId || "";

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

        const updated = {
          ...existing,
          title,
          content,
          folderId,
          updatedAt: new Date().toISOString(),
        };

        await requestToPromise(store.put(updated));
        return updated;
      }
    );
  },

  async deleteMemory(projectId, id) {
    return runTransaction(
      [STORES.MEMORIES],
      "readwrite",
      async (transaction) => {
        const store = transaction.objectStore(STORES.MEMORIES);
        const memory = await requestToPromise(store.get(id));

        if (!memory || memory.projectId !== projectId) {
          throw new Error("Memory not found in this project.");
        }

        await requestToPromise(store.delete(id));
      }
    );
  },
};

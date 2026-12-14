
const DATABASE_NAME = "pmm-memory";
const DATABASE_VERSION = 2;

const STORES = {
  PROJECTS: "projects",
  FOLDERS: "folders",
  MEMORIES: "memories",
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

      if (!database.objectStoreNames.contains(STORES.PROJECTS)) {
        const projectStore = database.createObjectStore(STORES.PROJECTS, {
          keyPath: "id",
        });

        for (const project of INITIAL_PROJECTS) {
          projectStore.add({
            ...project,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }
      }

      if (!database.objectStoreNames.contains(STORES.FOLDERS)) {
        const folderStore = database.createObjectStore(STORES.FOLDERS, {
          keyPath: "id",
        });

        folderStore.createIndex("folderId", "folderId", {
          unique: false,
        });
      }

      if (!database.objectStoreNames.contains(STORES.MEMORIES)) {
        const memoryStore = database.createObjectStore(STORES.MEMORIES, {
          keyPath: "id",
        });

        memoryStore.createIndex("folderId", "folderId", {
          unique: false,
        });

        memoryStore.createIndex("updatedAt", "updatedAt", {
          unique: false,
        });
      }

      const folderStore = transaction.objectStore(STORES.FOLDERS);
      const memoryStore = transaction.objectStore(STORES.MEMORIES);

      if (!folderStore.indexNames.contains("projectId")) {
        folderStore.createIndex("projectId", "projectId", {
          unique: false,
        });
      }

      if (!memoryStore.indexNames.contains("projectId")) {
        memoryStore.createIndex("projectId", "projectId", {
          unique: false,
        });
      }

      // Assign existing folders and memories to MYMODS.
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
      reject(transaction.error || new Error("Transaction aborted."));
  });
}

export { STORES };

const DB_NAME = "pmm-provider-registry";
const DB_VERSION = 5;
const STORE = "providers";
const PACKAGE_STORE = "providerPackages";
const PERMISSION_STORE = "providerPermissions";
const PRIVATE_DATA_STORE = "providerData";
const STAGING_STORE = "providerStaging";

function openProviderDatabase() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const database = request.result;
			if (!database.objectStoreNames.contains(STORE)) {
				database.createObjectStore(STORE, { keyPath: "id" });
			}
			if (!database.objectStoreNames.contains(PACKAGE_STORE)) {
				database.createObjectStore(PACKAGE_STORE, { keyPath: "providerId" });
			}
			if (!database.objectStoreNames.contains(PERMISSION_STORE)) {
				database.createObjectStore(PERMISSION_STORE, { keyPath: "providerId" });
			}
			if (!database.objectStoreNames.contains(PRIVATE_DATA_STORE)) {
				database.createObjectStore(PRIVATE_DATA_STORE, { keyPath: ["providerId", "key"] });
			}
			if (!database.objectStoreNames.contains(STAGING_STORE)) {
				database.createObjectStore(STAGING_STORE, { keyPath: "id" });
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error || new Error("Could not open Provider Registry."));
	});
}

export async function getInstalledProviders() {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE, "readonly");
		const request = transaction.objectStore(STORE).getAll();
		request.onsuccess = () => resolve(request.result || []);
		request.onerror = () => reject(request.error || new Error("Could not read installed providers."));
		transaction.oncomplete = () => database.close();
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Provider Registry read failed."));
		};
	});
}

export async function saveProviderRecord(record) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STORE, "readwrite");
		const store = transaction.objectStore(STORE);
		let validationError = null;
		const existingRequest = store.getAll();
		existingRequest.onsuccess = () => {
			const conflict = (existingRequest.result || []).find((item) => item.id !== record.id);
			if (conflict) {
				validationError = new Error("PMM supports one installed Storage Provider at a time. Remove the current provider before adding another.");
				transaction.abort();
				return;
			}
			store.put(record);
		};
		existingRequest.onerror = () => transaction.abort();
		transaction.oncomplete = () => {
			database.close();
			resolve(record);
		};
		transaction.onerror = () => {
			database.close();
			reject(validationError || transaction.error || new Error("Could not save provider record."));
		};
		transaction.onabort = () => {
			database.close();
			reject(validationError || transaction.error || new Error("Provider Registry write was aborted."));
		};
	});
}

export async function saveProviderPackage(packageRecord) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(PACKAGE_STORE, "readwrite");
		transaction.objectStore(PACKAGE_STORE).put(packageRecord);
		transaction.oncomplete = () => {
			database.close();
			resolve(packageRecord);
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not save provider package."));
		};
		transaction.onabort = () => {
			database.close();
			reject(transaction.error || new Error("Provider package write was aborted."));
		};
	});
}

export async function getProviderPackage(providerId) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(PACKAGE_STORE, "readonly");
		const request = transaction.objectStore(PACKAGE_STORE).get(providerId);
		request.onsuccess = () => resolve(request.result || null);
		request.onerror = () => reject(request.error || new Error("Could not read provider package."));
		transaction.oncomplete = () => database.close();
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Provider package read failed."));
		};
	});
}

export async function removeProviderRecord(providerId) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction([STORE, PACKAGE_STORE, PERMISSION_STORE, PRIVATE_DATA_STORE], "readwrite");
		transaction.objectStore(STORE).delete(providerId);
		transaction.objectStore(PACKAGE_STORE).delete(providerId);
		transaction.objectStore(PERMISSION_STORE).delete(providerId);
		const privateStore = transaction.objectStore(PRIVATE_DATA_STORE);
		const privateRequest = privateStore.getAll();
		privateRequest.onsuccess = () => {
			for (const item of privateRequest.result) {
				if (item.providerId === providerId) privateStore.delete([providerId, item.key]);
			}
		};
		transaction.oncomplete = () => {
			database.close();
			resolve();
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not remove provider record."));
		};
		transaction.onabort = () => {
			database.close();
			reject(transaction.error || new Error("Provider Registry write was aborted."));
		};
	});
}

export async function saveProviderInstallation(record, packageRecord) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction([STORE, PACKAGE_STORE], "readwrite");
		const providerStore = transaction.objectStore(STORE);
		let validationError = null;
		const existingRequest = providerStore.getAll();
		existingRequest.onsuccess = () => {
			const conflict = (existingRequest.result || []).find((item) => item.id !== record.id);
			if (conflict) {
				validationError = new Error("PMM supports one installed Storage Provider at a time. Remove the current provider before installing another.");
				transaction.abort();
				return;
			}
			providerStore.put(record);
			transaction.objectStore(PACKAGE_STORE).put(packageRecord);
		};
		existingRequest.onerror = () => transaction.abort();
		transaction.oncomplete = () => {
			database.close();
			resolve({ record, packageRecord });
		};
		transaction.onerror = () => {
			database.close();
			reject(validationError || transaction.error || new Error("Could not install provider package."));
		};
		transaction.onabort = () => {
			database.close();
			reject(validationError || transaction.error || new Error("Provider installation was rolled back."));
		};
	});
}

export async function getProviderPermissions(providerId) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(PERMISSION_STORE, "readonly");
		const request = transaction.objectStore(PERMISSION_STORE).get(providerId);
		request.onsuccess = () => resolve(request.result?.granted || []);
		request.onerror = () => reject(request.error || new Error("Could not read provider permissions."));
		transaction.oncomplete = () => database.close();
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Provider permission read failed."));
		};
	});
}

export async function saveProviderPermissions(providerId, granted) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(PERMISSION_STORE, "readwrite");
		transaction.objectStore(PERMISSION_STORE).put({
			providerId,
			granted: Array.from(new Set(granted)),
			updatedAt: new Date().toISOString(),
		});
		transaction.oncomplete = () => {
			database.close();
			resolve(granted);
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not save provider permissions."));
		};
		transaction.onabort = () => {
			database.close();
			reject(transaction.error || new Error("Provider permission update was aborted."));
		};
	});
}


/**
 * Stores a candidate provider separately from the active provider.
 * Staging is used only during a provider switch; it does not change the
 * active provider record until migration has been verified.
 */
export async function saveProviderStaging(candidate) {
	if (!candidate?.id || !candidate?.manifest || !candidate?.packageRecord) {
		throw new Error("A complete provider candidate is required for staging.");
	}
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STAGING_STORE, "readwrite");
		transaction.objectStore(STAGING_STORE).put({
			...candidate,
			stagedAt: new Date().toISOString(),
		});
		transaction.oncomplete = () => {
			database.close();
			resolve(candidate);
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not stage the replacement provider."));
		};
		transaction.onabort = () => {
			database.close();
			reject(transaction.error || new Error("Provider staging was aborted."));
		};
	});
}

export async function getAllProviderStaging() {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STAGING_STORE, "readonly");
		const request = transaction.objectStore(STAGING_STORE).getAll();
		request.onsuccess = () => resolve((request.result || []).sort((a, b) => String(b.stagedAt || "").localeCompare(String(a.stagedAt || ""))));
		request.onerror = () => reject(request.error || new Error("Could not read staged providers."));
		transaction.oncomplete = () => database.close();
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Provider staging read failed."));
		};
	});
}

export async function getProviderStaging(providerId) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STAGING_STORE, "readonly");
		const request = transaction.objectStore(STAGING_STORE).get(providerId);
		request.onsuccess = () => resolve(request.result || null);
		request.onerror = () => reject(request.error || new Error("Could not read the staged provider."));
		transaction.oncomplete = () => database.close();
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Provider staging read failed."));
		};
	});
}

export async function removeProviderStaging(providerId) {
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(STAGING_STORE, "readwrite");
		transaction.objectStore(STAGING_STORE).delete(providerId);
		transaction.oncomplete = () => {
			database.close();
			resolve();
		};
		transaction.onerror = () => {
			database.close();
			reject(transaction.error || new Error("Could not clear staged provider data."));
		};
		transaction.onabort = () => {
			database.close();
			reject(transaction.error || new Error("Clearing staged provider data was aborted."));
		};
	});
}


/**
 * Atomically makes a verified staged provider active and removes the previous
 * provider's local registry records. The caller must complete remote data
 * verification before invoking this function.
 */
export async function activateStagedProvider({
	oldProviderId,
	newProviderRecord,
	newPackageRecord,
	grantedPermissions = [],
}) {
	if (!newProviderRecord?.id || !newPackageRecord || newPackageRecord.providerId !== newProviderRecord.id) {
		throw new Error("The replacement provider installation is incomplete.");
	}
	const database = await openProviderDatabase();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(
			[STORE, PACKAGE_STORE, PERMISSION_STORE, PRIVATE_DATA_STORE, STAGING_STORE],
			"readwrite"
		);
		const providerStore = transaction.objectStore(STORE);
		const packageStore = transaction.objectStore(PACKAGE_STORE);
		const permissionStore = transaction.objectStore(PERMISSION_STORE);
		const privateStore = transaction.objectStore(PRIVATE_DATA_STORE);
		const stagingStore = transaction.objectStore(STAGING_STORE);
		let validationError = null;
		const stagedRequest = stagingStore.get(newProviderRecord.id);
		stagedRequest.onsuccess = () => {
			const staged = stagedRequest.result;
			if (!staged || staged.packageRecord?.version !== newPackageRecord.version) {
				validationError = new Error("The staged provider package is missing or has changed. Stage it again before activation.");
				transaction.abort();
				return;
			}
			providerStore.clear();
			packageStore.clear();
			permissionStore.clear();
			const privateRequest = privateStore.getAll();
			privateRequest.onsuccess = () => {
				for (const item of privateRequest.result || []) {
					privateStore.delete([item.providerId, item.key]);
				}
				providerStore.put(newProviderRecord);
				packageStore.put(newPackageRecord);
				permissionStore.put({
					providerId: newProviderRecord.id,
					granted: Array.from(new Set(grantedPermissions)),
					updatedAt: new Date().toISOString(),
				});
				stagingStore.delete(newProviderRecord.id);
			};
			privateRequest.onerror = () => transaction.abort();
		};
		stagedRequest.onerror = () => transaction.abort();
		transaction.oncomplete = () => {
			database.close();
			resolve({ activeProviderId: newProviderRecord.id, replacedProviderId: oldProviderId || null });
		};
		transaction.onerror = () => {
			database.close();
			reject(validationError || transaction.error || new Error("Could not activate the replacement provider."));
		};
		transaction.onabort = () => {
			database.close();
			reject(validationError || transaction.error || new Error("Provider activation was rolled back."));
		};
	});
}

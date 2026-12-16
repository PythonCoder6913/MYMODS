import { getLocalStorageOverview } from "./storageProvider";
import { googleDriveProvider } from "./googleDriveProvider";

/**
 * Central registry for PMM storage providers.
 *
 * Local is always available and remains the authoritative offline copy.
 * Cloud providers implement the same capability-oriented interface so
 * additional adapters can be registered without changing the UI.
 */
const providers = [
	{
		id: "local",
		name: "Local Storage",
		type: "local",
		isAlwaysAvailable: true,
		getOverview: getLocalStorageOverview,
		getConnection: () => ({
			provider: "local",
			status: "active",
		}),
	},
	googleDriveProvider,
];

export function getStorageProviders() {
	return [...providers];
}

export function getStorageProvider(providerId) {
	return providers.find((provider) => provider.id === providerId) || null;
}

export function getConnectedStorageProviders() {
	return providers.filter((provider) => {
		if (provider.type === "local" || provider.isAlwaysAvailable) {
			return true;
		}

		return provider.getConnection?.()?.status === "connected";
	});
}

export function getStorageProviderStatuses() {
	return providers.map((provider) => ({
		id: provider.id,
		name: provider.name,
		type: provider.type || "cloud",
		isAlwaysAvailable: Boolean(provider.isAlwaysAvailable),
		configured: provider.isConfigured ? provider.isConfigured() : true,
		connection: provider.getConnection?.() || null,
	}));
}

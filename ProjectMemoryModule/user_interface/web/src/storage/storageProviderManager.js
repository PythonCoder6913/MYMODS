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

const REQUIRED_PROVIDER_METHODS = [
	"connect",
	"upload",
	"download",
	"sync",
	"getStatus",
	"disconnect",
];

function unsupportedCapability(provider, capability) {
	return async () => {
		throw new Error(
			`${provider.name} does not support "${capability}" yet.`
		);
	};
}

/**
 * Returns a stable provider contract. Missing capabilities fail explicitly
 * instead of silently pretending that an operation succeeded.
 */
export function getStorageProviderContract(providerId) {
	const provider = getStorageProvider(providerId);
	if (!provider) return null;

	const contract = {
		id: provider.id,
		name: provider.name,
		type: provider.type || "cloud",
		isConfigured: provider.isConfigured || (() => true),
		connect: provider.connect || unsupportedCapability(provider, "connect"),
		upload: provider.upload || unsupportedCapability(provider, "upload"),
		download: provider.download || unsupportedCapability(provider, "download"),
		sync: provider.sync || unsupportedCapability(provider, "sync"),
		getStatus: provider.getStatus || provider.getConnection || (() => null),
		disconnect: provider.disconnect || unsupportedCapability(provider, "disconnect"),
	};

	const missing = REQUIRED_PROVIDER_METHODS.filter(
		(method) => typeof contract[method] !== "function"
	);
	if (missing.length) {
		throw new Error(
			`Storage provider "${provider.id}" is missing: ${missing.join(", ")}.`
		);
	}

	return contract;
}

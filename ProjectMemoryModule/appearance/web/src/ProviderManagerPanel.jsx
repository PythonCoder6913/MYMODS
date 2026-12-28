import { useEffect, useRef, useState } from "react";
import {
	AlertCircle,
	ArrowDownToLine,
	ArrowLeftRight,
	Check,
	Cloud,
	Code2,
	Globe,
	Link2,
	Package,
	Pencil,
	Plus,
	RefreshCw,
	ShieldCheck,
	Trash2,
	X,
} from "lucide-react";
import {
	getInstalledProviders,
	getAllProviderStaging,
	getProviderStaging,
	getProviderPackage,
	getProviderPermissions,
	removeProviderRecord,
	saveProviderStaging,
	removeProviderStaging,
	activateStagedProvider,
	saveProviderInstallation,
	saveProviderPermissions,
	saveProviderRecord,
} from "../../../connection/web/providerRegistry.js";
import { inspectProviderArchive } from "../../../connection/web/providerPackageInstaller";
import { createRestProviderPackage } from "../../../connection/web/restProviderAdapter";
import { createJavaScriptProviderRuntime } from "../../../connection/web/providerRuntime";
import { createProviderPermissionHandlers } from "../../../connection/web/providerPermissionHandlers";
import { createOAuthPkceRequest, exchangeOAuthAuthorizationCode, validateAuthenticationManifest, validateManualAuthenticationInput } from "../../../connection/web/providerAuthentication";
import { createWorkspaceBundle } from "../../../storage/web/workspaceBundle";
import { restoreWorkspaceBundle, validateWorkspaceBundle } from "../../../storage/web/workspaceRestore";
import "./ProviderManagerPanel.css";

const sharedProviderRuntimeInstances = new Map();
let sharedProviderRuntimeStates = {};
let sharedProviderConnectionStates = {};

const EMPTY_MANIFEST = `{
  "manifestVersion": 1,
  "id": "com.example.custom-storage",
  "name": "Custom Storage",
  "version": "1.0.0",
  "description": "An external PMM storage provider",
  "author": { "name": "Example Developer" },
  "runtime": {
    "type": "javascript",
    "entry": "provider.js",
    "apiVersion": "1.0"
  },
  "capabilities": {
    "upload": true,
    "download": true,
    "sync": false,
    "incrementalSync": false,
    "conflictDetection": false,
    "quotaReporting": false
  },
  "permissions": {
    "network": { "hosts": ["api.example.com"] },
    "storage": "provider-private"
  }
}`;

const SAMPLE_PROVIDER_MANIFEST = {
	manifestVersion: 1,
	id: "com.pmm.sample-local",
	name: "PMM Sample Local Provider",
	version: "1.0.0",
	description: "A no-network demo provider for testing the PMM provider runtime.",
	author: { name: "PMM Example" },
	runtime: { type: "javascript", entry: "provider.js", apiVersion: "1.0" },
	capabilities: {
		upload: true,
		download: true,
		sync: false,
		incrementalSync: false,
		conflictDetection: false,
		quotaReporting: false
	},
	permissions: {}
};

const SAMPLE_PROVIDER_SOURCE = `(() => {
	let connected = false;
	let lastUploadedBundle = null;

	globalThis.PMMProvider = {
		async initialize() {
			return { name: "PMM Sample Local Provider", version: "1.0.0", message: "Demo provider initialized. No network or external account is required." };
		},
		async connect() {
			connected = true;
			return { connected: true, message: "Demo connection established in this runtime." };
		},
		async disconnect() {
			connected = false;
			return { connected: false };
		},
		async upload(bundle) {
			if (!connected) throw new Error("Connect the demo provider before uploading.");
			if (!bundle || typeof bundle !== "object") throw new Error("A valid PMM workspace bundle is required.");
			lastUploadedBundle = bundle;
			return { ok: true, message: "Workspace bundle received in memory. Stop/Run clears this demo copy." };
		},
		async download() {
			if (!connected) throw new Error("Connect the demo provider before downloading.");
			if (!lastUploadedBundle) throw new Error("No demo backup exists yet. Upload the workspace first.");
			return lastUploadedBundle;
		},
		async deleteWorkspace() {
			if (!connected) throw new Error("Connect the demo provider before deleting its workspace.");
			lastUploadedBundle = null;
			return { deleted: true, message: "Demo workspace data deleted from provider memory." };
		}
	};
})();`;

function stableSerialize(value) {
	if (Array.isArray(value)) return "[" + value.map(stableSerialize).join(",") + "]";
	if (value && typeof value === "object") {
		const keys = Object.keys(value).sort();
		return "{" + keys.map((key) => JSON.stringify(key) + ":" + stableSerialize(value[key])).join(",") + "}";
	}
	return JSON.stringify(value);
}

function crc32(bytes) {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i += 1) {
		crc ^= bytes[i];
		for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function createStoredZip(entries) {
	const encoder = new TextEncoder();
	const localParts = [];
	const centralParts = [];
	let offset = 0;
	const write16 = (view, at, value) => view.setUint16(at, value, true);
	const write32 = (view, at, value) => view.setUint32(at, value >>> 0, true);

	for (const entry of entries) {
		const name = encoder.encode(entry.name);
		const data = encoder.encode(entry.content);
		const crc = crc32(data);
		const local = new Uint8Array(30 + name.length);
		const localView = new DataView(local.buffer);
		write32(localView, 0, 0x04034b50);
		write16(localView, 4, 20);
		write16(localView, 6, 0x0800);
		write16(localView, 8, 0);
		write32(localView, 14, crc);
		write32(localView, 18, data.length);
		write32(localView, 22, data.length);
		write16(localView, 26, name.length);
		local.set(name, 30);
		localParts.push(local, data);

		const central = new Uint8Array(46 + name.length);
		const centralView = new DataView(central.buffer);
		write32(centralView, 0, 0x02014b50);
		write16(centralView, 4, 20);
		write16(centralView, 6, 20);
		write16(centralView, 8, 0x0800);
		write16(centralView, 10, 0);
		write32(centralView, 16, crc);
		write32(centralView, 20, data.length);
		write32(centralView, 24, data.length);
		write16(centralView, 28, name.length);
		write32(centralView, 42, offset);
		central.set(name, 46);
		centralParts.push(central);
		offset += local.length + data.length;
	}

	const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
	const end = new Uint8Array(22);
	const endView = new DataView(end.buffer);
	write32(endView, 0, 0x06054b50);
	write16(endView, 8, entries.length);
	write16(endView, 10, entries.length);
	write32(endView, 12, centralSize);
	write32(endView, 16, offset);
	return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

function downloadSampleProvider() {
	const manifestText = JSON.stringify(SAMPLE_PROVIDER_MANIFEST, null, 2) + "\n";
	const archive = createStoredZip([
		{ name: "manifest.json", content: manifestText },
		{ name: "provider.js", content: SAMPLE_PROVIDER_SOURCE + "\n" }
	]);
	const url = URL.createObjectURL(archive);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = "sample-local-provider.pmm-provider";
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function validateManifest(manifest) {
	if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
		throw new Error("Manifest must be a JSON object.");
	}
	if (manifest.manifestVersion !== 1) throw new Error("Unsupported manifest version. Expected version 1.");
	if (!/^[a-z0-9]+([.-][a-z0-9]+)+$/.test(manifest.id || "")) {
		throw new Error("Provider ID must use reverse-domain format, for example com.example.provider.");
	}
	if (!manifest.name?.trim()) throw new Error("Provider name is required.");
	if (!/^\d+\.\d+\.\d+([+-][0-9A-Za-z.-]+)?$/.test(manifest.version || "")) {
		throw new Error("Provider version must use semantic versioning, for example 1.0.0.");
	}
	if (manifest.runtime?.type !== "javascript" && manifest.runtime?.type !== "wasm") {
		throw new Error("Runtime must be javascript or wasm.");
	}
	if (!manifest.runtime?.entry || typeof manifest.runtime.entry !== "string") {
		throw new Error("Runtime entry file is required.");
	}
	if (!manifest.capabilities || typeof manifest.capabilities !== "object") {
		throw new Error("Capability declarations are required.");
	}
	if (manifest.permissions?.network !== undefined && manifest.permissions.network !== false) {
		const hosts = manifest.permissions.network?.hosts;
		if (!Array.isArray(hosts) || hosts.length === 0 || hosts.length > 20) {
			throw new Error("Network permission must declare 1 to 20 exact HTTPS hostnames.");
		}
		for (const host of hosts) {
			if (typeof host !== "string" || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$/i.test(host)) {
				throw new Error("Invalid network hostname in permissions: " + host);
			}
		}
	}
	validateAuthenticationManifest(manifest.authentication, manifest.permissions || {});
	return manifest;
}

export default function ProviderManagerPanel() {
	const [providers, setProviders] = useState([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [showInstaller, setShowInstaller] = useState(false);
	const [method, setMethod] = useState("file");
	const [manifestText, setManifestText] = useState(EMPTY_MANIFEST);
	const [sourceUrl, setSourceUrl] = useState("");
	const [urlInstallMode, setUrlInstallMode] = useState("tracked");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const [pendingManifest, setPendingManifest] = useState(null);
	const [editingProvider, setEditingProvider] = useState(null);
	const [pendingPackage, setPendingPackage] = useState(null);
	const [permissionProvider, setPermissionProvider] = useState(null);
	const [permissionDraft, setPermissionDraft] = useState([]);
	const [permissionBusy, setPermissionBusy] = useState(false);
	const fileInputRef = useRef(null);
	const runtimeInstances = useRef(sharedProviderRuntimeInstances);
	const [runtimeStates, setRuntimeStatesReact] = useState(() => ({ ...sharedProviderRuntimeStates }));
	const [connectionStates, setConnectionStatesReact] = useState(() => ({ ...sharedProviderConnectionStates }));
	function setRuntimeStates(update) {
		setRuntimeStatesReact((current) => {
			const next = typeof update === "function" ? update(current) : update;
			sharedProviderRuntimeStates = next;
			return next;
		});
	}
	function setConnectionStates(update) {
		setConnectionStatesReact((current) => {
			const next = typeof update === "function" ? update(current) : update;
			sharedProviderConnectionStates = next;
			return next;
		});
	}
	const [authProvider, setAuthProvider] = useState(null);
	const [authMethodIndex, setAuthMethodIndex] = useState(0);
	const [authValues, setAuthValues] = useState({});
	const [authBusy, setAuthBusy] = useState(false);
	const [pendingProviderRestore, setPendingProviderRestore] = useState(null);
	const [providerRestorePhrase, setProviderRestorePhrase] = useState("");
	const [providerRestoreBusy, setProviderRestoreBusy] = useState(false);
	const [replaceMode, setReplaceMode] = useState(false);
	const [stagedCandidate, setStagedCandidate] = useState(null);
	const [migrationBusy, setMigrationBusy] = useState(false);
	const [builderMode, setBuilderMode] = useState("simple");
	const [simpleDraft, setSimpleDraft] = useState({ name: "", id: "", version: "1.0.0", description: "", baseUrl: "", uploadPath: "/upload", downloadPath: "/download", authType: "none", authFieldName: "apiKey", authHeader: "X-API-Key" });

	async function refreshProviders() {
		try {
			const [installed, staged] = await Promise.all([
				getInstalledProviders(),
				getAllProviderStaging(),
			]);
			setLoadError("");
			setProviders(installed);
			setStagedCandidate(staged[0] ? {
				id: staged[0].id,
				name: staged[0].name,
				version: staged[0].version,
				stagedAt: staged[0].stagedAt,
				manifest: staged[0].manifest,
				permissions: staged[0].permissions || {},
				runtime: staged[0].runtime,
			} : null);
		} catch (loadFailure) {
			setLoadError(loadFailure.message || "Could not load Provider Registry.");
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		let active = true;
		Promise.resolve().then(() => {
			if (active) return refreshProviders();
			return undefined;
		});
		return () => { active = false; };
	}, []);

	function openInstaller() {
		setShowInstaller(true);
		setMethod("file");
		setManifestText(EMPTY_MANIFEST);
		setSourceUrl("");
		setUrlInstallMode("tracked");
		setPendingManifest(null);
		setEditingProvider(null);
		setPendingPackage(null);
		setReplaceMode(providers.length > 0);
		setBuilderMode("simple");
		setSimpleDraft({ name: "", id: "", version: "1.0.0", description: "", baseUrl: "", uploadPath: "/upload", downloadPath: "/download", authType: "none", authFieldName: "apiKey", authHeader: "X-API-Key" });
		setMessage("");
		setError("");
	}

	function openEditor(provider) {
		setReplaceMode(false);
		setShowInstaller(true);
		setMethod("file");
		setEditingProvider(provider);
		setManifestText(JSON.stringify(provider.manifest, null, 2));
		setBuilderMode("simple");
		setSimpleDraft({ name: provider.manifest.name || "", id: provider.manifest.id || "", version: provider.manifest.version || "1.0.0", description: provider.manifest.description || "", baseUrl: provider.manifest.adapter?.baseUrl || "", uploadPath: provider.manifest.adapter?.upload?.path || "/upload", downloadPath: provider.manifest.adapter?.download?.path || "/download", authType: provider.manifest.adapter?.authentication || "none", authFieldName: provider.manifest.adapter?.credentialField || "apiKey", authHeader: provider.manifest.adapter?.authHeader || "X-API-Key" });
		setPendingManifest(null);
		setPendingPackage(null);
		setMessage("");
		setError("");
	}

	function closeInstaller() {
		if (busy) return;
		setReplaceMode(false);
		setShowInstaller(false);
		setPendingManifest(null);
		setEditingProvider(null);
		setPendingPackage(null);
		setError("");
	}

	async function inspectManifest(text, source) {
		setPendingPackage(null);
		setError("");
		setMessage("");
		setPendingManifest(null);
		try {
			const parsed = validateManifest(JSON.parse(text));
			if (editingProvider && parsed.id !== editingProvider.id) {
				throw new Error("Provider ID cannot be changed while editing. Remove and re-import it to use a different ID.");
			}
			const existing = providers.find((provider) => provider.id === parsed.id);
			if (!editingProvider && existing && existing.version === parsed.version) {
				throw new Error("This provider version is already registered.");
			}
			setPendingManifest({ manifest: parsed, source });
			setMessage(editingProvider ? "Manifest is valid. Review and save your changes." : "Manifest is valid. Review the details before adding it.");
		} catch (validationError) {
			setError(validationError.message || "Invalid provider manifest.");
		}
	}

	async function handleFileImport(event) {
		const file = event.target.files?.[0];
		if (!file) return;
		setError("");
		setMessage("");
		setPendingManifest(null);
		setPendingPackage(null);
		try {
			if (file.name.toLowerCase().endsWith(".pmm-provider")) {
				const inspected = await inspectProviderArchive(file);
				const parsed = validateManifest(inspected.manifest);
				const existing = providers.find((provider) => provider.id === parsed.id);
				if (existing && existing.version === parsed.version) {
					throw new Error("This provider version is already registered.");
				}
				setPendingManifest({ manifest: parsed, source: { type: "package", name: file.name } });
				setPendingPackage(inspected);
				setMethod("file");
				setMessage("Package structure, manifest, entry file and CRC checks passed. Review before installation.");
			} else if (file.name.toLowerCase().endsWith(".json")) {
				if (file.size > 256 * 1024) throw new Error("Manifest file exceeds the 256 KB limit.");
				const text = await file.text();
				setManifestText(text);
				setMethod("manifest");
				await inspectManifest(text, { type: "file", name: file.name });
			} else {
				throw new Error("Choose a .pmm-provider package or a manifest.json file.");
			}
		} catch (fileError) {
			setError(fileError.message || "Could not inspect the selected file.");
		} finally {
			event.target.value = "";
		}
	}

	async function handleUrlImport() {
		if (!sourceUrl.trim() || busy) return;
		setBusy(true);
		setError("");
		setMessage("");
		setPendingManifest(null);
		try {
			const parsedUrl = new URL(sourceUrl.trim());
			if (parsedUrl.protocol !== "https:") throw new Error("Provider manifest URLs must use HTTPS.");
			const response = await fetch(parsedUrl.href, { headers: { Accept: "application/json" } });
			if (!response.ok) throw new Error(`Manifest request failed (HTTP ${response.status}).`);
			const text = await response.text();
			if (text.length > 256 * 1024) throw new Error("Manifest exceeds the 256 KB limit.");
			setManifestText(text);
			await inspectManifest(text, { type: "url", url: urlInstallMode === "tracked" ? parsedUrl.href : null, updateTracking: urlInstallMode === "tracked" });
		} catch (urlError) {
			setError(urlError.message || "Could not fetch the provider manifest.");
		} finally {
			setBusy(false);
		}
	}

	function generateSimpleManifest() {
		setError("");
		setMessage("");
		try {
			const base = new URL(simpleDraft.baseUrl.trim());
			if (base.protocol !== "https:" || base.username || base.password) throw new Error("API Base URL must use HTTPS and cannot contain embedded credentials.");
			if (!simpleDraft.name.trim()) throw new Error("Provider name is required.");
			if (!/^[a-z0-9]+([.-][a-z0-9]+)+$/.test(simpleDraft.id.trim().toLowerCase())) throw new Error("Provider ID must use reverse-domain format, for example com.example.storage.");
			if (!/^[0-9]+[.][0-9]+[.][0-9]+([+-][0-9A-Za-z.-]+)?$/.test(simpleDraft.version.trim())) throw new Error("Version must use semantic versioning, for example 1.0.0.");
			if (!simpleDraft.uploadPath.trim().startsWith("/") || !simpleDraft.downloadPath.trim().startsWith("/")) throw new Error("Upload and Download endpoints must start with /.");
			const credentialId = simpleDraft.authFieldName.trim() || "apiKey";
			if (simpleDraft.authType !== "none" && !/^[a-z][a-z0-9_]{0,39}$/.test(credentialId)) throw new Error("Credential field ID must be a lowercase identifier.");
			const manifest = {
				manifestVersion: 1, id: simpleDraft.id.trim().toLowerCase(), name: simpleDraft.name.trim(), version: simpleDraft.version.trim(),
				description: simpleDraft.description.trim(), author: { name: "Provider Builder" },
				runtime: { type: "javascript", entry: "provider.js", apiVersion: "1.0" },
				capabilities: { upload: true, download: true, sync: false, incrementalSync: false, conflictDetection: false, quotaReporting: false },
				permissions: { network: { hosts: [base.hostname.toLowerCase()] } },
				adapter: { type: "rest", baseUrl: base.origin, upload: { method: "POST", path: simpleDraft.uploadPath.trim() }, download: { method: "GET", path: simpleDraft.downloadPath.trim() }, authentication: simpleDraft.authType, credentialField: credentialId, authHeader: "X-API-Key" }
			};
			if (simpleDraft.authType !== "none") manifest.authentication = { methods: [{ type: "manual", label: "API credentials", fields: [{ id: credentialId, label: simpleDraft.authType === "bearer" ? "Access token" : "API key", type: "password", required: true, secret: true }] }] };
			const parsed = validateManifest(manifest);
			const generatedPackage = createRestProviderPackage(parsed);
			setManifestText(JSON.stringify(parsed, null, 2));
			setPendingManifest({ manifest: parsed, source: { type: "simple-builder" } });
			setPendingPackage(generatedPackage);
			setMessage("REST adapter generated. Review the endpoints and permissions before installing.");
		} catch (builderError) { setError(builderError.message || "Could not generate provider configuration."); }
	}
	async function confirmAddProvider() {
		if (!pendingManifest || busy) return;
		setBusy(true);
		setError("");
		try {
			const { manifest, source } = pendingManifest;
			if (!editingProvider && providers.some((provider) => provider.id !== manifest.id) && !replaceMode) {
				throw new Error("Choose Replace Provider to stage a replacement without removing the current provider.");
			}
			const now = new Date().toISOString();
			const record = {
				...(editingProvider || {}),
				id: manifest.id,
				name: manifest.name,
				description: manifest.description || "",
				version: manifest.version,
				author: manifest.author?.name || "Unknown",
				runtime: manifest.runtime.type,
				capabilities: manifest.capabilities,
				permissions: manifest.permissions || {},
				manifest,
				source: editingProvider ? editingProvider.source : source,
				status: editingProvider ? editingProvider.status : "manifest-imported",
				installedAt: editingProvider?.installedAt || now,
				updatedAt: now,
			};
			if (replaceMode && !editingProvider) {
				if (!pendingPackage) throw new Error("Provider replacement requires a complete .pmm-provider package. A manifest alone cannot be migrated.");
				const packageRecord = { providerId: manifest.id, version: manifest.version, files: pendingPackage.files, installedAt: now };
				await saveProviderStaging({
					id: manifest.id,
					name: manifest.name,
					version: manifest.version,
					manifest,
					runtime: manifest.runtime.type,
					description: manifest.description || "",
					author: manifest.author?.name || "Unknown",
					permissions: manifest.permissions || {},
					source,
					packageRecord,
					packageFileCount: pendingPackage.fileCount,
					packageSize: pendingPackage.archiveSize,
					expandedSize: pendingPackage.expandedSize,
					status: "package-installed",
					installedAt: now,
				});
				setStagedCandidate({ id: manifest.id, name: manifest.name, version: manifest.version });
			} else if (pendingPackage && (!editingProvider || source.type === "simple-builder")) {
				await saveProviderInstallation(
					{ ...record, status: "package-installed", packageFileCount: pendingPackage.fileCount, packageSize: pendingPackage.archiveSize, expandedSize: pendingPackage.expandedSize },
					{ providerId: manifest.id, version: manifest.version, files: pendingPackage.files, installedAt: now }
				);
				if (editingProvider && source.type === "simple-builder") await saveProviderPermissions(manifest.id, []);
			} else {
				await saveProviderRecord(record);
			}
			await refreshProviders();
			setPendingManifest(null);
			setPendingPackage(null);
			setEditingProvider(null);
			setMessage(editingProvider ? "Provider metadata updated." : replaceMode ? "Replacement provider staged. The current provider remains active." : pendingPackage ? "Provider package installed and stored locally. Run it manually when you are ready." : "Provider manifest added to the local registry. Its code has not been installed or executed.");
		} catch (saveError) {
			setError(saveError.message || "Could not save provider manifest.");
		} finally {
			setBusy(false);
		}
	}

	async function prepareStagedProvider() {
		if (!stagedCandidate || migrationBusy) return;
		if (stagedCandidate.runtime !== "javascript") {
			setError("The JavaScript sandbox currently supports JavaScript replacement providers only.");
			return;
		}
		if (runtimeInstances.current.has(stagedCandidate.id)) {
			setError("The replacement provider is already running. Use Connect replacement to continue.");
			return;
		}
		setError("");
		setMessage("Preparing the replacement provider sandbox...");
		try {
			const staged = await getProviderStaging(stagedCandidate.id);
			if (!staged?.packageRecord?.files) throw new Error("The staged provider package is missing. Import it again.");
			const grantedPermissions = await getProviderPermissions(staged.id);
			let runtime;
			runtime = createJavaScriptProviderRuntime({
				manifest: staged.manifest,
				files: staged.packageRecord.files,
				grantedPermissions,
				permissionHandlers: createProviderPermissionHandlers(staged),
				onDisconnected: () => {
					runtime?.dispose();
					runtimeInstances.current.delete(staged.id);
					setRuntimeStates((current) => ({ ...current, [staged.id]: "stopped" }));
					setConnectionStates((current) => ({ ...current, [staged.id]: "disconnected" }));
				},
			});
			runtimeInstances.current.set(staged.id, runtime);
			await runtime.initialize();
			setRuntimeStates((current) => ({ ...current, [staged.id]: "running" }));
			setConnectionStates((current) => ({ ...current, [staged.id]: "disconnected" }));
			setMessage(staged.name + " is ready. Review its permissions, then connect it.");
		} catch (prepareError) {
			runtimeInstances.current.get(stagedCandidate.id)?.dispose();
			runtimeInstances.current.delete(stagedCandidate.id);
			setRuntimeStates((current) => ({ ...current, [stagedCandidate.id]: "error" }));
			setError(prepareError.message || "Could not prepare the replacement provider.");
			setMessage("");
		}
	}

	async function migrateToStagedProvider() {
		if (!stagedCandidate || providers.length !== 1 || migrationBusy) return;
		const sourceProvider = providers[0];
		const sourceRuntime = runtimeInstances.current.get(sourceProvider.id);
		if (sourceProvider.manifest.capabilities?.download !== true) {
			setError("The current provider does not declare the download capability required for migration.");
			return;
		}
		if (!sourceRuntime || connectionStates[sourceProvider.id] !== "connected") {
			setError("Run and connect the current provider before starting migration.");
			return;
		}
		setMigrationBusy(true);
		setError("");
		setMessage("Preparing provider migration...");
		let candidateRuntime = null;
		let activated = false;
		try {
			const staged = await getProviderStaging(stagedCandidate.id);
			if (!staged || staged.runtime !== "javascript") throw new Error("The staged provider package is missing or its runtime is not supported.");
			if (staged.manifest.capabilities?.upload !== true || staged.manifest.capabilities?.download !== true) {
				throw new Error("The replacement provider must declare both upload and download capabilities.");
			}
			candidateRuntime = runtimeInstances.current.get(staged.id);
			if (!candidateRuntime || connectionStates[staged.id] !== "connected") {
				throw new Error("Prepare and connect the replacement provider first. Its permissions and authentication must be approved before migration.");
			}
			const candidateRuntimePermissions = await getProviderPermissions(staged.id);
			setMessage("Reading the complete workspace from the current provider...");
			const sourceBundle = await sourceRuntime.invoke("download");
			validateWorkspaceBundle(sourceBundle);
			setMessage("Uploading workspace and Main History to the replacement provider...");
			const uploadResult = await candidateRuntime.invoke("upload", sourceBundle);
			if (uploadResult?.ok !== true && uploadResult?.uploaded !== true) throw new Error("Replacement provider did not explicitly confirm the upload.");
			setMessage("Downloading the replacement copy for integrity verification...");
			const verifiedBundle = await candidateRuntime.invoke("download");
			validateWorkspaceBundle(verifiedBundle);
			if (stableSerialize(sourceBundle) !== stableSerialize(verifiedBundle)) throw new Error("Verification failed: the downloaded data does not exactly match the source bundle. The current provider remains active.");
			const newRecord = {
				id: staged.id, name: staged.name, description: staged.description || "",
				version: staged.version, author: staged.author || "Unknown",
				runtime: staged.runtime, capabilities: staged.manifest.capabilities,
				permissions: staged.permissions || {}, manifest: staged.manifest,
				source: staged.source, status: "package-installed",
				installedAt: staged.installedAt, updatedAt: new Date().toISOString(),
				packageFileCount: staged.packageFileCount, packageSize: staged.packageSize,
				expandedSize: staged.expandedSize,
			};
			await activateStagedProvider({
				oldProviderId: sourceProvider.id,
				newProviderRecord: newRecord,
				newPackageRecord: staged.packageRecord,
				grantedPermissions: candidateRuntimePermissions,
			});
			activated = true;
			setMessage("Replacement provider verified and activated. Requesting deletion of the old provider data...");
			let deletionError = "";
			try {
				const deleteResult = await sourceRuntime.invoke("deleteWorkspace");
				if (deleteResult?.deleted !== true && deleteResult?.ok !== true) throw new Error(deleteResult?.message || "The old provider did not confirm data deletion.");
			} catch (failure) {
				deletionError = failure.message || "Could not delete the old provider data.";
			}
			try { await sourceRuntime.invoke("disconnect"); } catch (disconnectError) { console.warn("Old provider disconnect failed after migration:", disconnectError); }
			sourceRuntime.dispose();
			runtimeInstances.current.delete(sourceProvider.id);
			candidateRuntime.dispose();
			runtimeInstances.current.delete(staged.id);
			setRuntimeStates({});
			setConnectionStates({});
			await refreshProviders();
			await removeProviderStaging(staged.id).catch(() => {});
			setStagedCandidate(null);
			if (deletionError) {
				setMessage("Provider switch completed. " + deletionError + " The connection to the old provider was stopped and removed. Any remaining remote data must be deleted directly at that provider.");
				setError("Old provider data may still remain remotely. Its PMM connection has been removed.");
			} else {
				setMessage("Provider switch completed. The replacement was verified, activated, and the old provider confirmed deletion.");
			}
		} catch (migrationError) {
			candidateRuntime?.dispose();
			if (!activated) {
				runtimeInstances.current.delete(stagedCandidate.id);
				setRuntimeStates((current) => ({ ...current, [stagedCandidate.id]: "stopped" }));
				setConnectionStates((current) => ({ ...current, [stagedCandidate.id]: "disconnected" }));
			}
			if (activated) {
				try { await sourceRuntime.invoke("disconnect"); } catch (disconnectError) { console.warn("Old provider disconnect failed during cleanup:", disconnectError); }
				sourceRuntime.dispose();
				runtimeInstances.current.delete(sourceProvider.id);
				runtimeInstances.current.delete(stagedCandidate.id);
				setRuntimeStates({});
				setConnectionStates({});
				await refreshProviders();
				setStagedCandidate(null);
				setError("The replacement provider is already active, but post-activation cleanup needs attention: " + (migrationError.message || "unknown error"));
				setMessage("Provider activation succeeded. Do not retry the migration. Check the active provider and manually verify whether the old remote data was deleted.");
			} else {
				setError(migrationError.message || "Provider migration failed. The current provider remains active.");
				setMessage("");
			}
		} finally {
			setMigrationBusy(false);
		}
	}

	async function toggleProviderRuntime(provider) {
		const active = runtimeInstances.current.get(provider.id);
		if (active) {
			active.dispose();
			runtimeInstances.current.delete(provider.id);
			setRuntimeStates((current) => ({ ...current, [provider.id]: "stopped" }));
			setConnectionStates((current) => ({ ...current, [provider.id]: "disconnected" }));
			setMessage(provider.name + " sandbox stopped.");
			return;
		}
		const otherRuntime = Array.from(runtimeInstances.current.entries()).find(([providerId]) => providerId !== provider.id);
		if (otherRuntime) {
			setError("Only one Storage Provider can run at a time. Stop the currently running provider before starting another.");
			return;
		}
		if (providers.length > 1) {
			setError("This browser contains multiple providers from an older PMM setup. Remove all but one provider before running Storage.");
			return;
		}
		if (provider.runtime !== "javascript") {
			setError("The JavaScript sandbox currently supports JavaScript providers only. WASM runtime is planned for a later version.");
			return;
		}
		setRuntimeStates((current) => ({ ...current, [provider.id]: "starting" }));
		setError("");
		try {
			const [packageRecord, grantedPermissions] = await Promise.all([
				getProviderPackage(provider.id),
				getProviderPermissions(provider.id),
			]);
			if (!packageRecord || packageRecord.version !== provider.version) {
				throw new Error("The installed provider package is missing or does not match this manifest version.");
			}
			let runtime;
			runtime = createJavaScriptProviderRuntime({
				manifest: provider.manifest,
				files: packageRecord.files,
				grantedPermissions,
				permissionHandlers: createProviderPermissionHandlers(provider),
				onDisconnected: () => {
					runtime?.dispose();
					runtimeInstances.current.delete(provider.id);
					setRuntimeStates((current) => ({ ...current, [provider.id]: "stopped" }));
					setConnectionStates((current) => ({ ...current, [provider.id]: "disconnected" }));
				},
			});
			runtimeInstances.current.set(provider.id, runtime);
			await runtime.initialize();
			setRuntimeStates((current) => ({ ...current, [provider.id]: "running" }));
			setMessage(provider.name + " initialized inside the sandbox. Direct network access and PMM database access are blocked.");
		} catch (runtimeError) {
			runtimeInstances.current.get(provider.id)?.dispose();
			runtimeInstances.current.delete(provider.id);
			setRuntimeStates((current) => ({ ...current, [provider.id]: "error" }));
			setError(runtimeError.message || "Provider sandbox failed to initialize.");
		}
	}

	async function uploadWorkspaceToProvider(provider) {
		const runtime = runtimeInstances.current.get(provider.id);
		if (!runtime || connectionStates[provider.id] !== "connected") {
			setError("Connect the provider before uploading the workspace.");
			return;
		}
		try {
			const bundle = await createWorkspaceBundle();
			const result = await runtime.invoke("upload", bundle);
			setMessage(provider.name + " accepted the workspace upload request." + (result?.message ? " " + result.message : ""));
		} catch (uploadError) {
			setError(uploadError.message || "Workspace upload failed.");
		}
	}

	async function downloadWorkspaceFromProvider(provider) {
		const runtime = runtimeInstances.current.get(provider.id);
		if (!runtime || connectionStates[provider.id] !== "connected") {
			setError("Connect the provider before downloading a workspace.");
			return;
		}
		try {
			const bundle = await runtime.invoke("download");
			const validatedPreview = validateWorkspaceBundle(bundle);
			const replacedStoreNames = ["projects", "folders", "memories", "memoryVersions", "deletedProjects"];
			const preview = {
				...validatedPreview,
				storeCount: replacedStoreNames.length,
				counts: Object.fromEntries(
					replacedStoreNames.map((name) => [name, bundle.stores[name]?.length || 0])
				),
			};
			setPendingProviderRestore({ provider, bundle, preview });
			setProviderRestorePhrase("");
		} catch (downloadError) {
			setError(downloadError.message || "Workspace download failed validation.");
		}
	}

	async function confirmProviderWorkspaceRestore() {
		if (!pendingProviderRestore || providerRestorePhrase !== "REPLACE LOCAL WORKSPACE" || providerRestoreBusy) return;
		setProviderRestoreBusy(true);
		try {
			await restoreWorkspaceBundle(pendingProviderRestore.bundle, {
				confirmReplace: true,
				provider: {
					id: pendingProviderRestore.provider.id,
					name: pendingProviderRestore.provider.name,
					version: pendingProviderRestore.provider.version,
				},
			});
			setPendingProviderRestore(null);
			setProviderRestorePhrase("");
			window.location.reload();
		} catch (restoreError) {
			setError(restoreError.message || "Workspace restore failed.");
		} finally {
			setProviderRestoreBusy(false);
		}
	}

	async function toggleProviderConnection(provider) {
		const runtime = runtimeInstances.current.get(provider.id);
		if (!runtime) {
			setError("Start the provider sandbox before connecting.");
			return;
		}
		if (connectionStates[provider.id] === "connected") {
			try {
				await runtime.invoke("disconnect");
				setConnectionStates((current) => ({ ...current, [provider.id]: "disconnected" }));
				setMessage(provider.name + " disconnected.");
			} catch (connectionError) {
				setError(connectionError.message || "Provider disconnect operation failed.");
			}
			return;
		}
		const methods = provider.manifest.authentication?.methods || [{ type: "none", label: "No authentication required" }];
		const usableMethods = methods.filter((item) => ["manual", "none", "oauth2"].includes(item.type));
		if (!usableMethods.length) {
			setError("This provider declares an authentication method that PMM does not support.");
			return;
		}
		setAuthProvider(provider);
		setAuthMethodIndex(methods.indexOf(usableMethods[0]));
		setAuthValues({});
		setError("");
	}

	function waitForOAuthPopup(popup, expectedState) {
		return new Promise((resolve, reject) => {
			let settled = false;
			const finish = (error, result) => {
				if (settled) return;
				settled = true;
				window.removeEventListener("message", onMessage);
				window.clearInterval(closeCheck);
				window.clearTimeout(timeout);
				if (error) reject(error);
				else resolve(result);
			};
			const onMessage = (event) => {
				if (event.origin !== window.location.origin || event.source !== popup || event.data?.type !== "pmm-oauth-callback") return;
				if (event.data.state !== expectedState) {
					finish(new Error("OAuth state validation failed. The sign-in response was rejected."));
					return;
				}
				if (event.data.error) {
					finish(new Error(event.data.errorDescription || event.data.error));
					return;
				}
				if (!event.data.code) {
					finish(new Error("OAuth callback did not include an authorization code."));
					return;
				}
				finish(null, event.data.code);
			};
			window.addEventListener("message", onMessage);
			const closeCheck = window.setInterval(() => {
				if (popup.closed) finish(new Error("OAuth sign-in window was closed before completion."));
			}, 400);
			const timeout = window.setTimeout(() => finish(new Error("OAuth sign-in timed out.")), 5 * 60 * 1000);
		});
	}

	async function submitProviderAuthentication() {
		if (!authProvider || authBusy) return;
		const runtime = runtimeInstances.current.get(authProvider.id);
		if (!runtime) {
			setError("Provider sandbox is no longer running. Start it again before connecting.");
			setAuthProvider(null);
			return;
		}
		const methods = authProvider.manifest.authentication?.methods || [{ type: "none" }];
		const method = methods[authMethodIndex];
		setAuthBusy(true);
		setError("");
		let popup = null;
		try {
			let connectionInput = {};
			if (method?.type === "manual") {
				connectionInput = validateManualAuthenticationInput(method, authValues);
			} else if (method?.type === "oauth2") {
				const granted = await getProviderPermissions(authProvider.id);
				if (!granted.includes("network")) {
					throw new Error("Grant the provider's network permission before starting OAuth authentication.");
				}
				const redirectUri = new URL(import.meta.env.BASE_URL + "pmm-oauth-callback.html", window.location.origin).href;
				const request = await createOAuthPkceRequest(method, redirectUri);
				popup = window.open("about:blank", "pmm-oauth-" + authProvider.id, "popup=yes,width=560,height=720");
				if (!popup) throw new Error("The sign-in window was blocked. Allow popups for PMM and try again.");
				popup.location.href = request.authorizationUrl;
				const code = await waitForOAuthPopup(popup, request.state);
				const token = await exchangeOAuthAuthorizationCode(method, code, request.verifier, request.redirectUri);
				connectionInput = { authentication: "oauth2", ...token };
			} else {
				connectionInput = {};
			}
			const result = await runtime.invoke("connect", connectionInput);
			if (result?.connected !== true && result?.ok !== true) {
				throw new Error(result?.message || "Provider did not explicitly confirm a successful connection.");
			}
			setConnectionStates((current) => ({ ...current, [authProvider.id]: "connected" }));
			setMessage(authProvider.name + " reported a successful connection." + (result?.message ? " " + result.message : ""));
			setAuthProvider(null);
			setAuthValues({});
		} catch (connectionError) {
			if (popup && !popup.closed) popup.close();
			setError(connectionError.message || "Provider authentication failed.");
		} finally {
			setAuthBusy(false);
		}
	}

	async function openPermissions(provider) {
		setPermissionProvider(provider);
		setPermissionBusy(true);
		setError("");
		try {
			setPermissionDraft(await getProviderPermissions(provider.id));
		} catch (permissionError) {
			setError(permissionError.message || "Could not load provider permissions.");
		} finally {
			setPermissionBusy(false);
		}
	}

	async function savePermissions() {
		if (!permissionProvider || permissionBusy) return;
		const declared = Object.entries(permissionProvider.permissions || {})
			.filter(([, value]) => value !== false && value !== null && value !== undefined)
			.map(([name]) => name);
		if (permissionDraft.some((permission) => !declared.includes(permission))) {
			setError("A permission grant does not match the provider manifest.");
			return;
		}
		setPermissionBusy(true);
		try {
			if (runtimeInstances.current.has(permissionProvider.id)) {
				throw new Error("Stop this provider manually before changing its permissions. PMM will not stop a running adapter automatically.");
			}
			await saveProviderPermissions(permissionProvider.id, permissionDraft);
			setMessage("Provider permissions saved. They will apply the next time its sandbox runs.");
			setPermissionProvider(null);
		} catch (permissionError) {
			setError(permissionError.message || "Could not save provider permissions.");
		} finally {
			setPermissionBusy(false);
		}
	}

	async function handleRemove(provider) {
		if (!window.confirm(`Remove ${provider.name} from the local Provider Registry?`)) return;
		try {
			const runtime = runtimeInstances.current.get(provider.id);
			runtime?.dispose();
			runtimeInstances.current.delete(provider.id);
			setRuntimeStates((current) => ({ ...current, [provider.id]: "stopped" }));
			setConnectionStates((current) => ({ ...current, [provider.id]: "disconnected" }));
			await removeProviderRecord(provider.id);
			await refreshProviders();
			setMessage(`${provider.name} was removed from the local registry.`);
			setError("");
		} catch (removeError) {
			setError(removeError.message || "Could not remove provider.");
		}
	}

	return (
		<div className="provider-manager">
			<div className="provider-manager-heading">
				<div>
					<h2>Storage Providers</h2>
					<p>One provider is active at a time. To change it, stage a replacement, verify the copied workspace, then switch over.</p>
				</div>
				<div className="provider-heading-actions">
					<button type="button" className="provider-sample-button" onClick={downloadSampleProvider}>
						<ArrowDownToLine size={15} /> Download Sample
					</button>
					<button type="button" className="provider-add-button" onClick={openInstaller} title={providers.length > 0 ? "Stage a replacement without removing the active provider." : "Add your first Storage Provider"}>
						{providers.length > 0 ? <ArrowLeftRight size={16} /> : <Plus size={16} />} {providers.length > 0 ? "Replace Provider" : "Add Provider"}
					</button>
				</div>
			</div>

			<div className="provider-manager-info">
				<ShieldCheck size={17} />
				<span>Provider packages run only when you choose Run. Each provider is isolated in a sandbox and can access network or private storage only through granted permission bridges.</span>
			</div>

			{loadError && <p className="provider-message error"><AlertCircle size={15} />{loadError}</p>}
			{stagedCandidate && providers.length === 1 && (
				<div className="provider-message success">
					<div className="provider-staged-summary">
						<strong>Replacement ready: {stagedCandidate.name} v{stagedCandidate.version}</strong>
						<span>The current provider stays active until the new provider passes a full read-back verification.</span>
						<div className="provider-migration-steps">
							<div className="provider-migration-step complete"><span>1</span><div><strong>Package staged</strong><small>Replacement package is stored locally.</small></div><Check size={15} /></div>
							<div className={runtimeStates[stagedCandidate.id] === "running" ? "provider-migration-step complete" : "provider-migration-step"}><span>2</span><div><strong>Run and connect replacement</strong><small>{runtimeStates[stagedCandidate.id] === "running" ? connectionStates[stagedCandidate.id] === "connected" ? "Replacement is ready. Also Run and Connect the current provider below." : "Replacement is running. Connect it, then Run and Connect the current provider below." : "Review permissions, then start its sandbox. The current provider must also be Running and Connected."}</small></div>{runtimeStates[stagedCandidate.id] === "running" && connectionStates[stagedCandidate.id] === "connected" ? <Check size={15} /> : null}</div>
							<div className="provider-migration-step"><span>3</span><div><strong>Verify and switch</strong><small>PMM uploads the workspace, downloads it back, compares it, then activates the replacement.</small></div><RefreshCw size={15} /></div>
						</div>
					</div>
					<div className="provider-staged-actions">
						<button type="button" onClick={() => openPermissions(stagedCandidate)} disabled={migrationBusy}>Permissions</button>
						{!runtimeStates[stagedCandidate.id] || runtimeStates[stagedCandidate.id] === "stopped" || runtimeStates[stagedCandidate.id] === "error" ? (
							<button type="button" onClick={prepareStagedProvider} disabled={migrationBusy}>Run replacement</button>
						) : (
							<>
								{connectionStates[stagedCandidate.id] !== "connected" ? (
									<button type="button" onClick={() => toggleProviderConnection(stagedCandidate)} disabled={migrationBusy}>Connect replacement</button>
								) : (
									<button type="button" onClick={migrateToStagedProvider} disabled={migrationBusy}>{migrationBusy ? "Migrating..." : "Start Provider Migration"}</button>
								)}
								<button type="button" onClick={() => toggleProviderRuntime(stagedCandidate)} disabled={migrationBusy}>Stop</button>
							</>
						)}
						<button type="button" onClick={async () => {
							if (runtimeInstances.current.has(stagedCandidate.id)) {
								runtimeInstances.current.get(stagedCandidate.id).dispose();
								runtimeInstances.current.delete(stagedCandidate.id);
							}
							await removeProviderStaging(stagedCandidate.id);
							setRuntimeStates((current) => { const next = { ...current }; delete next[stagedCandidate.id]; return next; });
							setConnectionStates((current) => { const next = { ...current }; delete next[stagedCandidate.id]; return next; });
							setStagedCandidate(null);
							setMessage("Staged replacement discarded.");
						}} disabled={migrationBusy}>Discard</button>
					</div>
				</div>
			)}
			{providers.length > 1 && <p className="provider-message error"><AlertCircle size={15} />This browser has multiple providers from an older setup. Remove all but one before using Storage. Existing provider records are kept until you remove them.</p>}
			{message && <p className="provider-message success"><Check size={15} />{message}</p>}
			{error && !showInstaller && <p className="provider-message error"><AlertCircle size={15} />{error}</p>}

			<div className="provider-list-heading">
				<strong>Active Storage Provider</strong>
				<span>{providers.length === 1 ? "1 provider installed" : providers.length > 1 ? "Legacy multiple-provider setup" : "No provider installed"}</span>
			</div>

			{loading ? (
				<div className="provider-empty"><RefreshCw size={20} /><span>Loading Provider Registry...</span></div>
			) : providers.length === 0 ? (
				<div className="provider-empty">
					<Package size={27} />
					<strong>No providers added yet</strong>
					<span>Install one provider to use as the PMM storage destination.</span>
					<button type="button" className="provider-empty-action" onClick={openInstaller}>Add your first provider</button>
				</div>
			) : (
				<div className="provider-cards">
					{providers.map((provider) => (
						<article className="provider-card" key={provider.id}>
							<div className="provider-card-icon"><Cloud size={19} /></div>
							<div className="provider-card-main">
								<div className="provider-card-title">
									<strong>{provider.name}</strong>
									<span className="provider-state provider-state-active">Active storage</span>
									<span className="provider-runtime-state">{runtimeStates[provider.id] === "running" ? connectionStates[provider.id] === "connected" ? "Running · Connected" : "Running · Disconnected" : "Runtime stopped"}</span>
								</div>
								<p>{provider.description || "No description provided."}</p>
								<div className="provider-card-meta">
									<span>{provider.id}</span>
									<span>v{provider.version}</span>
									<span>{provider.runtime.toUpperCase()}</span>
									<span>{provider.status === "package-installed" ? "Package installed · Runtime disabled" : provider.source?.type === "url" && provider.source?.url ? "Update source linked" : "Local metadata"}</span>
								</div>
							</div>
							<div className="provider-card-actions">
								{provider.status === "package-installed" && provider.runtime === "javascript" && (
									<button type="button" className="provider-run-button" onClick={() => toggleProviderRuntime(provider)} disabled={runtimeStates[provider.id] === "starting"}>
										{runtimeStates[provider.id] === "starting" ? "Starting..." : runtimeStates[provider.id] === "running" ? "Stop" : "Run"}
									</button>
								)}
								{runtimeStates[provider.id] === "running" && (
									<button type="button" className="provider-connect-button" onClick={() => toggleProviderConnection(provider)}>
										{connectionStates[provider.id] === "connected" ? "Disconnect" : "Connect"}
									</button>
								)}
								{runtimeStates[provider.id] === "running" && connectionStates[provider.id] === "connected" && provider.manifest.capabilities?.upload === true && (
									<button type="button" className="provider-connect-button" onClick={() => uploadWorkspaceToProvider(provider)}>Upload</button>
								)}
								{runtimeStates[provider.id] === "running" && connectionStates[provider.id] === "connected" && provider.manifest.capabilities?.download === true && (
									<button type="button" className="provider-connect-button" onClick={() => downloadWorkspaceFromProvider(provider)}>Download</button>
								)}
								<button type="button" className="provider-permission-button" onClick={() => openPermissions(provider)} title="Manage permissions" aria-label={"Manage permissions for " + provider.name}>
									<ShieldCheck size={15} />
								</button>
								<button type="button" className="provider-edit-button" onClick={() => openEditor(provider)} title="Edit provider" aria-label={`Edit ${provider.name}`}>
									<Pencil size={15} />
								</button>
								<button type="button" className="provider-remove-button" onClick={() => handleRemove(provider)} title="Remove provider" aria-label={`Remove ${provider.name}`}>
									<Trash2 size={16} />
								</button>
							</div>
						</article>
					))}
				</div>
			)}

			{showInstaller && (
				<div className="provider-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeInstaller(); }}>
					<section className="provider-installer-modal" role="dialog" aria-modal="true" aria-labelledby="provider-installer-title">
						<div className="provider-modal-heading">
							<div><Package size={19} /><strong id="provider-installer-title">{editingProvider ? `Edit ${editingProvider.name}` : "Add Storage Provider"}</strong></div>
							<button type="button" onClick={closeInstaller} disabled={busy} aria-label="Close"><X size={18} /></button>
						</div>
						<p className="provider-modal-description">{editingProvider ? "Update the installed provider manifest and its declared capabilities or permissions." : replaceMode ? "Stage a replacement .pmm-provider package. The current provider remains active until migration is verified." : "Install one provider from your device, a remote URL, or a pasted JSON manifest."}</p>
						<div className="provider-builder-switch" role="group" aria-label="Provider builder mode">
							<button type="button" className={builderMode === "simple" ? "active" : ""} onClick={() => { setBuilderMode("simple"); setPendingManifest(null); setError(""); }}>Simple</button>
							<button type="button" className={builderMode === "advanced" ? "active" : ""} onClick={() => { setBuilderMode("advanced"); setPendingManifest(null); setError(""); }}>Advanced</button>
						</div>
						{builderMode === "simple" ? (
							<div className="provider-simple-builder">
								<div className="provider-simple-section"><strong>Provider details</strong><div className="provider-simple-grid">
									<label>Name<input value={simpleDraft.name} onChange={(event) => setSimpleDraft((v) => ({ ...v, name: event.target.value }))} placeholder="My Cloud Storage" /></label>
									<label>Provider ID<input value={simpleDraft.id} onChange={(event) => setSimpleDraft((v) => ({ ...v, id: event.target.value }))} placeholder="com.example.storage" disabled={Boolean(editingProvider)} /></label>
									<label>Version<input value={simpleDraft.version} onChange={(event) => setSimpleDraft((v) => ({ ...v, version: event.target.value }))} /></label>
									<label>Description<input value={simpleDraft.description} onChange={(event) => setSimpleDraft((v) => ({ ...v, description: event.target.value }))} /></label>
								</div></div>
								<div className="provider-simple-section"><strong>REST API connection</strong><div className="provider-simple-grid">
									<label className="wide">API Base URL<input value={simpleDraft.baseUrl} onChange={(event) => setSimpleDraft((v) => ({ ...v, baseUrl: event.target.value }))} placeholder="https://api.example.com" /></label>
									<label>Upload endpoint<input value={simpleDraft.uploadPath} onChange={(event) => setSimpleDraft((v) => ({ ...v, uploadPath: event.target.value }))} /></label>
									<label>Download endpoint<input value={simpleDraft.downloadPath} onChange={(event) => setSimpleDraft((v) => ({ ...v, downloadPath: event.target.value }))} /></label>
								</div><p>The API must accept the complete PMM workspace as JSON on Upload and return that same workspace structure as JSON on Download. The server must allow browser CORS requests from this PMM site.</p></div>
								<div className="provider-simple-section"><strong>Authentication</strong><div className="provider-simple-grid">
									<label>Authentication<select value={simpleDraft.authType} onChange={(event) => setSimpleDraft((v) => ({ ...v, authType: event.target.value }))}><option value="none">None</option><option value="api-key">API key</option><option value="bearer">Bearer token</option></select></label>
									{simpleDraft.authType !== "none" && <label>Credential field ID<input value={simpleDraft.authFieldName} onChange={(event) => setSimpleDraft((v) => ({ ...v, authFieldName: event.target.value }))} /></label>}

								</div><p>Credentials are requested at connection time and are not saved in the Provider Registry.</p></div>
								<button type="button" className="provider-validate-button" onClick={generateSimpleManifest}>Generate Provider Configuration</button>
							</div>
						) : (
							<>
						<div className="provider-import-tabs">
							<button type="button" className={method === "file" ? "active" : ""} onClick={() => { setMethod("file"); setPendingManifest(null); setError(""); }}><ArrowDownToLine size={15} /> File</button>
							<button type="button" className={method === "url" ? "active" : ""} onClick={() => { setMethod("url"); setPendingManifest(null); setError(""); }}><Link2 size={15} /> URL</button>
							<button type="button" className={method === "manifest" ? "active" : ""} onClick={() => { setMethod("manifest"); setPendingManifest(null); setError(""); }}><Code2 size={15} /> Manifest</button>
						</div>

						{method === "file" && (
							<div className="provider-import-panel">
								<input ref={fileInputRef} type="file" accept={editingProvider ? ".json,application/json" : ".json,.pmm-provider,application/json,application/zip"} onChange={handleFileImport} />
								<p>{editingProvider ? "Choose an updated manifest.json file for this provider (maximum 256 KB). The Provider ID must remain unchanged." : `Choose a .pmm-provider ZIP package (maximum 5 MB) or a manifest.json file (maximum 256 KB). ${replaceMode ? "Replacement requires a complete .pmm-provider package." : "Package code is stored but not executed."}`}</p>
							</div>
						)}
						{!editingProvider && method === "url" && (
							<div className="provider-import-panel">
								<label htmlFor="provider-source-url">Manifest URL (HTTPS)</label>
								<div className="provider-url-row">
									<input id="provider-source-url" type="url" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://example.com/provider/manifest.json" />
									<button type="button" onClick={handleUrlImport} disabled={!sourceUrl.trim() || busy}>{busy ? "Fetching..." : "Fetch"}</button>
								</div>
								<div className="provider-url-mode"><label><input type="radio" name="provider-url-mode" checked={urlInstallMode === "local"} onChange={() => setUrlInstallMode("local")} /> Fetch once, do not track</label><label><input type="radio" name="provider-url-mode" checked={urlInstallMode === "tracked"} onChange={() => setUrlInstallMode("tracked")} /> Track URL for updates</label></div><p>Only the manifest is fetched in this preview. No code is downloaded or executed.</p>
							</div>
						)}
						{method === "manifest" && (
							<div className="provider-import-panel">
								<label htmlFor="provider-manifest-json">Provider manifest (JSON)</label>
								<textarea id="provider-manifest-json" value={manifestText} onChange={(event) => { setManifestText(event.target.value); setPendingManifest(null); }} rows={12} spellCheck="false" />
								<button type="button" className="provider-validate-button" onClick={() => inspectManifest(manifestText, { type: "manual" })}>Validate Manifest</button>
							</div>
						)}

							</>
						)}
						{error && <p className="provider-message error"><AlertCircle size={15} />{error}</p>}
						{message && <p className="provider-message success"><Check size={15} />{message}</p>}
						{pendingManifest && (
							<div className="provider-review">
								<strong>Manifest review</strong>
								<div><span>Name</span><b>{pendingManifest.manifest.name}</b></div>
								<div><span>Provider ID</span><b>{pendingManifest.manifest.id}</b></div>
								<div><span>Version</span><b>{pendingManifest.manifest.version}</b></div>
								<div><span>Runtime</span><b>{pendingManifest.manifest.runtime.type.toUpperCase()}</b></div>
								<div><span>Capabilities</span><b>{Object.entries(pendingManifest.manifest.capabilities).filter(([, enabled]) => enabled === true).map(([key]) => key).join(", ") || "None declared"}</b></div>
								<div><span>Source</span><b>{pendingManifest.source.type === "url" ? (pendingManifest.source.updateTracking ? "Remote URL, tracked" : "Remote URL, one-time") : pendingManifest.source.type === "file" ? pendingManifest.source.name : pendingManifest.source.type === "simple-builder" ? "Simple Builder · REST adapter" : "Manual"}</b></div>
								<p><AlertCircle size={14} /> {pendingPackage && pendingManifest.source.type === "simple-builder" ? "PMM generated a JavaScript REST adapter. It runs only inside the provider sandbox, and network requests require explicit permission." : pendingPackage ? "The package will be stored locally after ZIP, path, size and CRC validation. Code execution stays disabled until you choose Run." : "This registers metadata only. No provider code is downloaded or executed."}</p>
								{pendingPackage && <div><span>Package files</span><b>{pendingPackage.fileCount} files · {(pendingPackage.expandedSize / 1024).toFixed(1)} KB expanded</b></div>}
								<button type="button" className="provider-confirm-button" onClick={confirmAddProvider} disabled={busy}>{busy ? "Saving..." : editingProvider ? "Save Changes" : "Add to Provider Registry"}</button>
							</div>
						)}
						<div className="provider-modal-footer">
							<span><Globe size={14} /> HTTPS sources only</span>
							<button type="button" onClick={closeInstaller} disabled={busy}>Close</button>
						</div>
					</section>
				</div>
			)}

			{permissionProvider && (
				<div className="provider-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !permissionBusy) setPermissionProvider(null); }}>
					<section className="provider-installer-modal provider-permissions-modal" role="dialog" aria-modal="true" aria-labelledby="provider-permissions-title">
						<div className="provider-modal-heading">
							<div><ShieldCheck size={19} /><strong id="provider-permissions-title">Permissions · {permissionProvider.name}</strong></div>
							<button type="button" onClick={() => setPermissionProvider(null)} disabled={permissionBusy} aria-label="Close"><X size={18} /></button>
						</div>
						<p className="provider-modal-description">Review each permission declared by this provider. Nothing is granted automatically.</p>
						{permissionBusy ? <div className="provider-empty">Loading permissions...</div> : Object.entries(permissionProvider.permissions || {}).filter(([, value]) => value !== false && value !== null && value !== undefined).length === 0 ? (
							<div className="provider-empty">This provider does not declare additional permissions.</div>
						) : Object.entries(permissionProvider.permissions || {}).filter(([, value]) => value !== false && value !== null && value !== undefined).map(([name, value]) => (
							<label className="provider-permission-row" key={name}>
								<input type="checkbox" checked={permissionDraft.includes(name)} onChange={(event) => setPermissionDraft((current) => event.target.checked ? [...current, name] : current.filter((item) => item !== name))} />
								<span><strong>{name}</strong><small>{name === "network" ? "Allows requests only through the PMM permission bridge. Direct network access remains blocked in the sandbox." : name === "storage" ? "Allows use of the provider's isolated private storage namespace." : "Declared value: " + String(value)}</small></span>
							</label>
						))}
						<div className="provider-modal-footer">
							<span><ShieldCheck size={14} /> Changes are stored locally</span>
							<div><button type="button" onClick={() => setPermissionProvider(null)} disabled={permissionBusy}>Cancel</button><button type="button" className="provider-confirm-button" onClick={savePermissions} disabled={permissionBusy}>Save Permissions</button></div>
						</div>
					</section>
				</div>
			)}

			{authProvider && (
				<div className="provider-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !authBusy) { setAuthProvider(null); setAuthValues({}); } }}>
					<section className="provider-installer-modal provider-auth-modal" role="dialog" aria-modal="true" aria-labelledby="provider-auth-title">
						<div className="provider-modal-heading">
							<div><ShieldCheck size={19} /><strong id="provider-auth-title">Connect · {authProvider.name}</strong></div>
							<button type="button" onClick={() => { setAuthProvider(null); setAuthValues({}); }} disabled={authBusy} aria-label="Close"><X size={18} /></button>
						</div>
						<p className="provider-modal-description">Enter the connection details requested by this provider. PMM keeps these values in memory for this connection attempt and does not save them in the Provider Registry.</p>
						{(authProvider.manifest.authentication?.methods || [{ type: "none", label: "No authentication required" }]).length > 1 && (
							<div className="provider-auth-methods">
								{authProvider.manifest.authentication.methods.map((item, index) => (
									<button type="button" key={item.type} className={authMethodIndex === index ? "active" : ""} onClick={() => { setAuthMethodIndex(index); setAuthValues({}); }} disabled={authBusy}>
										{item.label || (item.type === "manual" ? "Manual credentials" : "OAuth 2.0")}
									</button>
								))}
							</div>
						)}
						{(() => {
							const method = (authProvider.manifest.authentication?.methods || [{ type: "none" }])[authMethodIndex];
							if (method?.type === "oauth2") {
								return <div className="provider-auth-notice"><AlertCircle size={16} /> Sign in opens a separate window and uses Authorization Code + PKCE. The provider must register this exact redirect URL: {new URL(import.meta.env.BASE_URL + "pmm-oauth-callback.html", window.location.origin).href} The token endpoint must allow browser CORS requests. Access tokens are passed to the running provider in memory and are not saved by PMM.</div>;
							}
							if (method?.type !== "manual") return <div className="provider-auth-notice"><ShieldCheck size={16} /> This provider does not require credentials.</div>;
							return <div className="provider-auth-fields">{method.fields.map((field) => (
								<label className="provider-auth-field" key={field.id}>
									<span>{field.label}{field.required === false ? " (optional)" : ""}</span>
									<input
										type={field.type === "password" || field.secret ? "password" : field.type || "text"}
										value={authValues[field.id] || ""}
										onChange={(event) => setAuthValues((current) => ({ ...current, [field.id]: event.target.value }))}
										placeholder={field.placeholder || ""}
										autoComplete="off"
										disabled={authBusy}
									/>
								</label>
							))}</div>;
						})()}
						{error && <p className="provider-message error"><AlertCircle size={15} />{error}</p>}
						<div className="provider-modal-footer">
							<span><ShieldCheck size={14} /> Credentials are not persisted</span>
							<div>
								<button type="button" onClick={() => { setAuthProvider(null); setAuthValues({}); }} disabled={authBusy}>Cancel</button>
								<button type="button" className="provider-confirm-button" onClick={submitProviderAuthentication} disabled={authBusy}>{authBusy ? "Connecting..." : "Connect"}</button>
							</div>
						</div>
					</section>
				</div>
			)}

			{pendingProviderRestore && (
				<div className="provider-modal-backdrop" role="presentation">
					<section className="provider-installer-modal provider-restore-modal" role="dialog" aria-modal="true" aria-labelledby="provider-restore-title">
						<div className="provider-modal-heading">
							<div><AlertCircle size={19} /><strong id="provider-restore-title">Pull Workspace from Provider?</strong></div>
							<button type="button" onClick={() => { setPendingProviderRestore(null); setProviderRestorePhrase(""); }} disabled={providerRestoreBusy} aria-label="Close"><X size={18} /></button>
						</div>
						<p className="provider-modal-description">The workspace downloaded from {pendingProviderRestore.provider.name} passed structural validation. Pull replaces Local Projects, Folders, Memories, legacy Memory Versions and Deleted Project recovery archives. Existing Local Global History, Change Sets, Events and checkpoints are preserved. PMM records this Pull as a new Change Set with Provider details and creates a new reconstruction checkpoint.</p>
						<div className="provider-restore-summary">
							<strong>Incoming data to replace Local</strong>
							<span>{pendingProviderRestore.preview.storeCount} stores to replace · Exported {pendingProviderRestore.preview.exportedAt || "date unavailable"}</span>
							{Object.entries(pendingProviderRestore.preview.counts || {}).map(([name, count]) => <span key={name}>{name}: {count}</span>)}
						</div>
						<label className="provider-restore-confirm-label" htmlFor="provider-restore-confirm">Type REPLACE LOCAL WORKSPACE to continue</label>
						<input id="provider-restore-confirm" className="provider-restore-confirm-input" value={providerRestorePhrase} onChange={(event) => setProviderRestorePhrase(event.target.value)} autoComplete="off" />
						<div className="provider-modal-footer">
							<span><ShieldCheck size={14} /> Atomic database transaction</span>
							<div><button type="button" onClick={() => { setPendingProviderRestore(null); setProviderRestorePhrase(""); }} disabled={providerRestoreBusy}>Cancel</button><button type="button" className="provider-restore-danger-button" onClick={confirmProviderWorkspaceRestore} disabled={providerRestoreBusy || providerRestorePhrase !== "REPLACE LOCAL WORKSPACE"}>{providerRestoreBusy ? "Pulling..." : "Pull & Replace Workspace"}</button></div>
						</div>
					</section>
				</div>
			)}
		</div>
	);
}

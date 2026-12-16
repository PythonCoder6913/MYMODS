import { createWorkspaceBundle } from "./workspaceBundle";

const GOOGLE_IDENTITY_SCRIPT = "https://accounts.google.com/gsi/client";
const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GOOGLE_DRIVE_API = "https://www.googleapis.com/drive/v3";
const GOOGLE_DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const CONNECTION_STORAGE_KEY = "pmm-storage-google-drive";
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();

let identityScriptPromise = null;

function getGoogleIdentity() {
	return window.google?.accounts?.oauth2;
}

export function isGoogleDriveConfigured() {
	return Boolean(GOOGLE_CLIENT_ID);
}

/**
 * Load Google's maintained Identity Services library.
 * Call this before the user presses the Connect button so the OAuth
 * request itself can be started synchronously from that user gesture.
 */
export function loadGoogleIdentityServices() {
	if (getGoogleIdentity()) return Promise.resolve();

	if (identityScriptPromise) return identityScriptPromise;

	identityScriptPromise = new Promise((resolve, reject) => {
		const existingScript = document.querySelector(
			`script[src="${GOOGLE_IDENTITY_SCRIPT}"]`
		);

		if (existingScript) {
			existingScript.addEventListener("load", () => {
				if (getGoogleIdentity()) resolve();
				else reject(new Error("Google Identity Services did not initialize."));
			}, { once: true });
			existingScript.addEventListener("error", () => {
				identityScriptPromise = null;
				reject(new Error("Could not load Google Identity Services."));
			}, { once: true });
			return;
		}

		const script = document.createElement("script");
		script.src = GOOGLE_IDENTITY_SCRIPT;
		script.async = true;
		script.defer = true;
		script.onload = () => {
			if (getGoogleIdentity()) resolve();
			else reject(new Error("Google Identity Services did not initialize."));
		};
		script.onerror = () => {
			identityScriptPromise = null;
			reject(new Error("Could not load Google Identity Services."));
		};
		document.head.appendChild(script);
	});

	return identityScriptPromise;
}

/**
 * Starts OAuth consent. The Identity Services script must already be loaded.
 * Access tokens are deliberately kept in memory and are never persisted.
 */
export function requestGoogleDriveAccessToken() {
	if (!GOOGLE_CLIENT_ID) {
		throw new Error(
			"Google Drive is not configured. Set VITE_GOOGLE_CLIENT_ID in the web app environment."
		);
	}

	const identity = getGoogleIdentity();
	if (!identity) {
		throw new Error(
			"Google authorization is still loading. Wait a moment and try again."
		);
	}

	return new Promise((resolve, reject) => {
		const tokenClient = identity.initTokenClient({
			client_id: GOOGLE_CLIENT_ID,
			scope: GOOGLE_DRIVE_SCOPE,
			callback: (response) => {
				if (response?.error) {
					reject(new Error(response.error_description || response.error));
					return;
				}

				if (!response?.access_token) {
					reject(new Error("Google did not return an access token."));
					return;
				}

				resolve(response.access_token);
			},
			error_callback: (error) => {
				reject(new Error(error?.message || "Google authorization was cancelled."));
			},
		});

		tokenClient.requestAccessToken({ prompt: "select_account" });
	});
}

function readConnectionMetadata() {
	try {
		const value = window.localStorage.getItem(CONNECTION_STORAGE_KEY);
		return value ? JSON.parse(value) : null;
	} catch {
		return null;
	}
}

function saveConnectionMetadata(metadata) {
	window.localStorage.setItem(
		CONNECTION_STORAGE_KEY,
		JSON.stringify(metadata)
	);
}

async function driveRequest(url, accessToken, options = {}) {
	const response = await fetch(url, {
		...options,
		headers: {
			Authorization: `Bearer ${accessToken}`,
			...(options.headers || {}),
		},
	});

	if (!response.ok) {
		let detail = "";
		try {
			const body = await response.json();
			detail = body.error?.message || "";
		} catch {
			// Keep the HTTP status as the fallback message.
		}

		const requestError = new Error(
			detail || `Google Drive request failed (HTTP ${response.status}).`
		);
		requestError.status = response.status;
		throw requestError;
	}

	if (response.status === 204) return null;
	return response.json();
}

async function ensureDriveFolder(accessToken, existingFolderId) {
	if (existingFolderId) {
		try {
			const existingFolder = await driveRequest(
				`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(existingFolderId)}?fields=id,name,mimeType,trashed`,
				accessToken
			);
			if (!existingFolder.trashed) return existingFolder;
		} catch (error) {
			if (error.status !== 404) throw error;
		}
	}

	const folder = await driveRequest(
		`${GOOGLE_DRIVE_API}/files?fields=id,name,mimeType`,
		accessToken,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				name: "Project Memory Module",
				mimeType: "application/vnd.google-apps.folder",
			}),
		}
	);

	return folder;
}

async function ensureWorkspaceFile(accessToken, folderId, existingFileId) {
	if (existingFileId) {
		try {
			const existingFile = await driveRequest(
				`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(existingFileId)}?fields=id,name,mimeType,trashed`,
				accessToken
			);
			if (!existingFile.trashed) return existingFile;
		} catch (error) {
			if (error.status !== 404) throw error;
		}
	}

	return driveRequest(
		`${GOOGLE_DRIVE_API}/files?fields=id,name,mimeType`,
		accessToken,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				name: "workspace.json",
				mimeType: "application/json",
				parents: [folderId],
				appProperties: {
					application: "project-memory-module",
					purpose: "workspace-sync",
				},
			}),
		}
	);
}

async function uploadWorkspaceFile(accessToken, fileId, bundle) {
	const payload = JSON.stringify(bundle);
	const initiation = await fetch(
		`${GOOGLE_DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=resumable&fields=id,name,mimeType,modifiedTime,size`,
		{
			method: "PATCH",
			headers: {
				Authorization: `Bearer ${accessToken}`,
				"Content-Type": "application/json; charset=UTF-8",
				"X-Upload-Content-Type": "application/json",
			},
			body: JSON.stringify({ name: "workspace.json" }),
		}
	);

	if (!initiation.ok) {
		throw new Error(
			`Could not start the Google Drive upload (HTTP ${initiation.status}).`
		);
	}

	const uploadUrl = initiation.headers.get("Location");
	if (!uploadUrl) {
		throw new Error("Google Drive did not return a resumable upload URL.");
	}

	const uploadResponse = await fetch(uploadUrl, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: payload,
	});

	if (!uploadResponse.ok) {
		let detail = "";
		try {
			const body = await uploadResponse.json();
			detail = body.error?.message || "";
		} catch {
			// Use the HTTP status if Drive returned no JSON error.
		}
		throw new Error(
			detail || `Workspace upload failed (HTTP ${uploadResponse.status}).`
		);
	}

	return uploadResponse.json();
}

async function downloadWorkspaceFile(accessToken, fileId) {
	if (!accessToken) {
		throw new Error("A Google Drive access token is required.");
	}
	if (!fileId) {
		throw new Error("No Google Drive workspace file is linked to this connection.");
	}

	const response = await fetch(
		`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`,
		{
			headers: { Authorization: `Bearer ${accessToken}` },
		}
	);

	if (!response.ok) {
		throw new Error(`Could not download the Google Drive workspace (HTTP ${response.status}).`);
	}

	const bundle = await response.json();
	if (
		bundle?.format !== "project-memory-module-workspace" ||
		bundle?.formatVersion !== 1 ||
		!bundle?.stores ||
		typeof bundle.stores !== "object"
	) {
		throw new Error("The Google Drive file is not a supported PMM Workspace bundle.");
	}

	return bundle;
}

export function getGoogleDriveConnection() {
	const metadata = readConnectionMetadata();
	if (!metadata?.folderId || !metadata?.fileId) return null;

	return {
		provider: "google-drive",
		status: metadata.status || "connected",
		folderId: metadata.folderId,
		fileId: metadata.fileId,
		connectedAt: metadata.connectedAt || null,
		lastUploadedAt: metadata.lastUploadedAt || null,
	};
}

/**
 * Uploads the complete Local workspace to Google Drive.
 * Local IndexedDB is read-only throughout this operation.
 */
export async function uploadInitialWorkspaceToGoogleDrive(accessToken) {
	if (!accessToken) {
		throw new Error("A Google Drive access token is required.");
	}

	const previous = readConnectionMetadata();
	const folder = await ensureDriveFolder(accessToken, previous?.folderId);

	saveConnectionMetadata({
		...previous,
		status: "initial-upload-pending",
		folderId: folder.id,
		connectedAt: previous?.connectedAt || new Date().toISOString(),
	});

	const file = await ensureWorkspaceFile(
		accessToken,
		folder.id,
		previous?.fileId
	);

	saveConnectionMetadata({
		...readConnectionMetadata(),
		fileId: file.id,
	});

	const bundle = await createWorkspaceBundle();
	const uploadedFile = await uploadWorkspaceFile(
		accessToken,
		file.id,
		bundle
	);

	const lastUploadedAt = new Date().toISOString();
	saveConnectionMetadata({
		...readConnectionMetadata(),
		status: "connected",
		lastUploadedAt,
	});

	return {
		provider: "google-drive",
		fileId: uploadedFile.id || file.id,
		fileName: uploadedFile.name || "workspace.json",
		size: Number(uploadedFile.size) || new Blob([JSON.stringify(bundle)]).size,
		lastUploadedAt,
	};
}

/**
 * Removes PMM's local connection metadata only.
 * It does not delete the cloud backup or revoke Google account consent.
 */
export function disconnectGoogleDrive() {
	window.localStorage.removeItem(CONNECTION_STORAGE_KEY);
}

export const googleDriveProvider = {
	id: "google-drive",
	type: "cloud",
	name: "Google Drive",
	isConfigured: isGoogleDriveConfigured,
	loadAuthorizationLibrary: loadGoogleIdentityServices,
	requestAccessToken: requestGoogleDriveAccessToken,
	getConnection: getGoogleDriveConnection,
	getStatus: getGoogleDriveConnection,
	connect: requestGoogleDriveAccessToken,
	upload: uploadInitialWorkspaceToGoogleDrive,
	uploadInitialWorkspace: uploadInitialWorkspaceToGoogleDrive,
	download: downloadWorkspaceFile,
	sync: async () => {
		throw new Error(
			"Two-way Google Drive synchronization is not implemented yet."
		);
	},
	disconnect: disconnectGoogleDrive,
};

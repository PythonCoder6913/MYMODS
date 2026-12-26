import { authenticateRequest } from "./auth.js";

const JSON_HEADERS = {
	"Content-Type": "application/json; charset=utf-8",
	"Cache-Control": "no-store",
	"X-Content-Type-Options": "nosniff"
};
const PAIRING_TTL_SECONDS = 5 * 60;
const CREDENTIAL_TTL_SECONDS = 90 * 24 * 60 * 60;
const CLIENT_TYPES = new Set(["mcp", "rest", "sdk"]);
const ALLOWED_PERMISSIONS = new Set(["read", "change"]);

function json(status, body) {
	return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function getAllowedOrigins(env) {
	return new Set(String(env.WEB_ORIGINS || "").split(",").map(value => {
		try {
			const url = new URL(value.trim());
			return url.protocol === "https:" ? url.origin : "";
		} catch {
			return "";
		}
	}).filter(Boolean));
}

function applyCors(response, request, env) {
	const origin = request.headers.get("Origin");
	if (!origin || !getAllowedOrigins(env).has(origin)) return response;
	const headers = new Headers(response.headers);
	headers.set("Access-Control-Allow-Origin", origin);
	headers.append("Vary", "Origin");
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
}

function handlePreflight(request, env) {
	const origin = request.headers.get("Origin") || "";
	const requestedMethod = request.headers.get("Access-Control-Request-Method") || "";
	const requestedHeaders = (request.headers.get("Access-Control-Request-Headers") || "")
		.split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
	const allowedHeaders = new Set(["authorization", "content-type"]);
	const valid = getAllowedOrigins(env).has(origin) &&
		["GET", "POST"].includes(requestedMethod.toUpperCase()) &&
		requestedHeaders.every(header => allowedHeaders.has(header));
	if (!valid) return json(403, { error: "cors_origin_or_request_not_allowed" });
	return new Response(null, {
		status: 204,
		headers: {
			"Access-Control-Allow-Origin": origin,
			"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
			"Access-Control-Allow-Headers": "Authorization, Content-Type",
			"Access-Control-Max-Age": "600",
			"Cache-Control": "no-store",
			"Vary": "Origin"
		}
	});
}

async function readJson(request) {
	const MAX_BODY_BYTES = 16_384;
	const declaredLength = Number(request.headers.get("Content-Length") || 0);

	if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
		return { ok: false, response: json(413, { error: "payload_too_large" }) };
	}

	const reader = request.body?.getReader();
	if (!reader) {
		return { ok: false, response: json(400, { error: "invalid_json" }) };
	}

	try {
		const chunks = [];
		let totalBytes = 0;

		while (true) {
			const { done, value } = await reader.read();
			if (done) break;

			totalBytes += value.byteLength;
			if (totalBytes > MAX_BODY_BYTES) {
				await reader.cancel();
				return { ok: false, response: json(413, { error: "payload_too_large" }) };
			}

			chunks.push(value);
		}

		const bytes = new Uint8Array(totalBytes);
		let offset = 0;

		for (const chunk of chunks) {
			bytes.set(chunk, offset);
			offset += chunk.byteLength;
		}

		const body = JSON.parse(new TextDecoder().decode(bytes));

		if (!body || typeof body !== "object" || Array.isArray(body)) {
			throw new Error("Invalid body");
		}

		return { ok: true, body };
	} catch {
		return { ok: false, response: json(400, { error: "invalid_json" }) };
	}
}

function randomToken(bytes = 32) {
	const data = crypto.getRandomValues(new Uint8Array(bytes));
	let binary = "";
	for (const byte of data) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256(value) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function validString(value, maxLength) {
	return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength;
}


function credentialUnauthorized() {
	return new Response(JSON.stringify({ error: "invalid_credential" }), {
		status: 401,
		headers: { ...JSON_HEADERS, "WWW-Authenticate": "Bearer" }
	});
}

async function authenticateCredential(request, env) {
	const token = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "")?.[1] || "";
	if (!token || token.length > 256) return { ok: false, response: credentialUnauthorized() };

	const now = Math.floor(Date.now() / 1000);
	try {
		const credentialHash = await sha256(token);
		const credential = await env.DB.prepare(`
			SELECT id, user_id, client_name, client_type, scope_json, permissions_json, expires_at
			FROM connection_credentials
			WHERE credential_hash = ? AND status = 'active' AND expires_at > ?
			LIMIT 1
		`).bind(credentialHash, now).first();

		if (!credential) return { ok: false, response: credentialUnauthorized() };

		const touched = await env.DB.prepare(`
			UPDATE connection_credentials
			SET last_used_at = ?
			WHERE id = ? AND status = 'active' AND expires_at > ?
		`).bind(now, credential.id, now).run();

		if (!touched.meta?.changes) return { ok: false, response: credentialUnauthorized() };

		return {
			ok: true,
			credential: {
				id: credential.id,
				userId: credential.user_id,
				clientName: credential.client_name,
				clientType: credential.client_type,
				scope: JSON.parse(credential.scope_json),
				permissions: JSON.parse(credential.permissions_json),
				expiresAt: credential.expires_at
			}
		};
	} catch {
		return { ok: false, response: json(503, { error: "credential_validation_failed" }) };
	}
}

async function listCredentials(env, user) {
	try {
		const result = await env.DB.prepare(`
			SELECT id, client_name, client_type, scope_json, permissions_json,
				status, expires_at, created_at, last_used_at, revoked_at
			FROM connection_credentials
			WHERE user_id = ?
			ORDER BY created_at DESC
			LIMIT 100
		`).bind(user.id).all();

		return json(200, {
			credentials: (result.results || []).map(item => ({
				id: item.id,
				clientName: item.client_name,
				clientType: item.client_type,
				scope: JSON.parse(item.scope_json),
				permissions: JSON.parse(item.permissions_json),
				status: item.status,
				expiresAt: item.expires_at,
				createdAt: item.created_at,
				lastUsedAt: item.last_used_at,
				revokedAt: item.revoked_at
			}))
		});
	} catch {
		return json(503, { error: "credential_list_unavailable" });
	}
}

async function revokeCredential(request, env, user) {
	const parsed = await readJson(request);
	if (!parsed.ok) return parsed.response;
	const { credentialId } = parsed.body;
	if (!validString(credentialId, 64)) return json(400, { error: "invalid_credential_id" });

	const now = Math.floor(Date.now() / 1000);
	try {
		const result = await env.DB.prepare(`
			UPDATE connection_credentials
			SET status = 'revoked', revoked_at = ?
			WHERE id = ? AND user_id = ? AND status = 'active'
		`).bind(now, credentialId, user.id).run();

		if (!result.meta?.changes) return json(404, { error: "credential_not_available" });
		return json(200, { id: credentialId, status: "revoked" });
	} catch {
		return json(503, { error: "credential_revocation_failed" });
	}
}

async function listPairings(env, user) {
	try {
		const result = await env.DB.prepare(`
			SELECT id, client_name, client_type, scope_json, permissions_json,
				status, expires_at, created_at, approved_at, consumed_at
			FROM pairing_sessions WHERE user_id = ?
			ORDER BY created_at DESC LIMIT 100
		`).bind(user.id).all();
		return json(200, {
			pairings: (result.results || []).map(item => ({
				id: item.id, clientName: item.client_name, clientType: item.client_type,
				scope: JSON.parse(item.scope_json), permissions: JSON.parse(item.permissions_json),
				status: item.status, expiresAt: item.expires_at, createdAt: item.created_at,
				approvedAt: item.approved_at, consumedAt: item.consumed_at
			}))
		});
	} catch {
		return json(503, { error: "pairing_list_unavailable" });
	}
}
async function createPairing(request, env, user) {
	const parsed = await readJson(request);
	if (!parsed.ok) return parsed.response;
	const body = parsed.body;
	if (!validString(body.clientName, 80) || !CLIENT_TYPES.has(body.clientType || "mcp")) {
		return json(400, { error: "invalid_client", message: "A clientName (max 80 characters) and supported clientType are required." });
	}
	if (!Array.isArray(body.scope) || body.scope.length < 1 || body.scope.length > 50 ||
		body.scope.some(item => !validString(item, 120))) {
		return json(400, { error: "invalid_scope" });
	}
	const permissions = body.permissions;
	if (!Array.isArray(permissions) || permissions.length < 1 || permissions.length > 2 ||
		permissions.some(item => !ALLOWED_PERMISSIONS.has(item)) ||
		new Set(permissions).size !== permissions.length) {
		return json(400, { error: "invalid_permissions", allowed: ["read", "change"] });
	}

	const id = crypto.randomUUID();
	const pairingCode = randomToken(32);
	const now = Math.floor(Date.now() / 1000);
	const expiresAt = now + PAIRING_TTL_SECONDS;
	try {
		await env.DB.prepare(`
			INSERT INTO pairing_sessions
			(id, user_id, client_name, client_type, scope_json, permissions_json, pairing_code_hash, status, expires_at, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
		`).bind(
			id, user.id, body.clientName.trim(), body.clientType || "mcp",
			JSON.stringify([...new Set(body.scope.map(item => item.trim()))]),
			JSON.stringify(permissions), await sha256(pairingCode), expiresAt, now
		).run();
	} catch {
		return json(503, { error: "storage_unavailable" });
	}
	return json(201, {
		id,
		pairingCode,
		status: "pending",
		expiresIn: PAIRING_TTL_SECONDS
	});
}

async function approvePairing(request, env, user) {
	const parsed = await readJson(request);
	if (!parsed.ok) return parsed.response;
	const { id, pairingCode } = parsed.body;
	if (!validString(id, 64) || !validString(pairingCode, 128)) {
		return json(400, { error: "invalid_pairing" });
	}
	const now = Math.floor(Date.now() / 1000);
	try {
		const result = await env.DB.prepare(`
			UPDATE pairing_sessions
			SET status = 'approved', approved_at = ?
			WHERE id = ? AND user_id = ? AND pairing_code_hash = ?
				AND status = 'pending' AND expires_at > ?
		`
		).bind(now, id, user.id, await sha256(pairingCode), now).run();
		if (!result.meta?.changes) {
			return json(404, { error: "pairing_not_available", message: "The pairing request is invalid, expired, already handled, or belongs to another account." });
		}
		return json(200, { id, status: "approved" });
	} catch {
		return json(503, { error: "storage_unavailable" });
	}
}

async function exchangePairing(request, env) {
	const parsed = await readJson(request);
	if (!parsed.ok) return parsed.response;
	const { id, pairingCode } = parsed.body;
	if (!validString(id, 64) || !validString(pairingCode, 128)) {
		return json(400, { error: "invalid_pairing" });
	}
	const now = Math.floor(Date.now() / 1000);
	const credentialId = crypto.randomUUID();
	const credential = randomToken(32);
	const credentialHash = await sha256(credential);
	const pairingHash = await sha256(pairingCode);
	const expiresAt = now + CREDENTIAL_TTL_SECONDS;

	try {
		const session = await env.DB.prepare(`
			SELECT user_id, client_name, client_type, scope_json, permissions_json
			FROM pairing_sessions
			WHERE id = ? AND pairing_code_hash = ? AND status = 'approved' AND expires_at > ?
			LIMIT 1
		`).bind(id, pairingHash, now).first();
		if (!session) return json(404, { error: "pairing_not_available" });

		// D1 batch is transactional. The conditional consume plus the unique
		// pairing_session_id index prevents two concurrent exchanges from issuing
		// separate credentials for the same approved session.
		const results = await env.DB.batch([
			env.DB.prepare(`
				UPDATE pairing_sessions
				SET status = 'consumed', consumed_at = ?
				WHERE id = ? AND pairing_code_hash = ? AND status = 'approved' AND expires_at > ?
			`).bind(now, id, pairingHash, now),
			env.DB.prepare(`
				INSERT INTO connection_credentials
				(id, user_id, pairing_session_id, client_name, client_type, scope_json, permissions_json, credential_hash, status, expires_at, created_at)
				SELECT ?, user_id, id, client_name, client_type, scope_json, permissions_json, ?, 'active', ?, ?
				FROM pairing_sessions
				WHERE id = ? AND status = 'consumed' AND consumed_at = ?
			`).bind(credentialId, credentialHash, expiresAt, now, id, now)
		]);
		if (!results[0]?.meta?.changes || !results[1]?.meta?.changes) {
			return json(409, { error: "pairing_already_exchanged" });
		}
		return json(200, {
			credential,
			tokenType: "Bearer",
			expiresIn: CREDENTIAL_TTL_SECONDS,
			client: { name: session.client_name, type: session.client_type },
			scope: JSON.parse(session.scope_json),
			permissions: JSON.parse(session.permissions_json)
		});
	} catch {
		return json(503, { error: "credential_issuance_failed" });
	}
}


const SYNC_DEVICE_TYPES = new Set(["web", "desktop", "mobile"]);

function normalizeSyncScope(value) {
	if (Array.isArray(value)) {
		return { version: 1, mode: "selected", projects: value, memories: [] };
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	if (value.version !== 1 || !["all", "selected"].includes(value.mode)) return null;
	const projects = value.projects ?? [];
	const memories = value.memories ?? [];
	if (!Array.isArray(projects) || !Array.isArray(memories) ||
		projects.length > 50 || memories.length > 100 ||
		projects.some(id => !validString(id, 120)) ||
		memories.some(id => !validString(id, 120)) ||
		new Set(projects).size !== projects.length ||
		new Set(memories).size !== memories.length) return null;
	if (value.mode === "selected" && projects.length === 0 && memories.length === 0) return null;
	if (value.mode === "all" && (projects.length || memories.length)) return null;
	return { version: 1, mode: value.mode, projects, memories };
}

async function requireEnabledSync(env, user) {
	try {
		const preferences = await env.DB.prepare(`
			SELECT enabled, scope_json FROM workspace_sync_preferences
			WHERE user_id = ? LIMIT 1
		`).bind(user.id).first();
		if (!preferences?.enabled) {
			return { ok: false, response: json(409, { error: "cloud_sync_not_enabled" }) };
		}
		const scope = normalizeSyncScope(JSON.parse(preferences.scope_json));
		if (!scope) {
			return { ok: false, response: json(409, { error: "sync_scope_not_configured" }) };
		}
		return { ok: true, scope };
	} catch {
		return { ok: false, response: json(503, { error: "sync_preferences_unavailable" }) };
	}
}

async function registerSyncDevice(request, env, user) {
	const consent = await requireEnabledSync(env, user);
	if (!consent.ok) return consent.response;
	const parsed = await readJson(request);
	if (!parsed.ok) return parsed.response;
	const { deviceName, clientType = "web" } = parsed.body;
	if (!validString(deviceName, 80) || !SYNC_DEVICE_TYPES.has(clientType)) {
		return json(400, { error: "invalid_device", message: "A deviceName (max 80 characters) and supported clientType are required." });
	}

	const id = crypto.randomUUID();
	const now = Math.floor(Date.now() / 1000);
	try {
		await env.DB.batch([
			env.DB.prepare(`
				INSERT INTO workspace_sync_devices
					(id, user_id, device_name, client_type, status, created_at, last_seen_at)
				VALUES (?, ?, ?, ?, 'active', ?, ?)
			`).bind(id, user.id, deviceName.trim(), clientType, now, now),
			env.DB.prepare(`
				INSERT INTO workspace_sync_cursors
					(user_id, device_id, uploaded_global_version, downloaded_global_version, updated_at)
				VALUES (?, ?, 0, 0, ?)
			`).bind(user.id, id, now)
		]);
		return json(201, {
			device: {
				id,
				deviceName: deviceName.trim(),
				clientType,
				status: "active",
				createdAt: now,
				lastSeenAt: now
			},
			cursor: { uploadedGlobalVersion: 0, downloadedGlobalVersion: 0 }
		});
	} catch {
		return json(503, { error: "sync_device_registration_failed" });
	}
}

async function listSyncDevices(env, user) {
	try {
		const result = await env.DB.prepare(`
			SELECT d.id, d.device_name, d.client_type, d.status, d.created_at,
				d.last_seen_at, d.revoked_at,
				c.uploaded_global_version, c.downloaded_global_version
			FROM workspace_sync_devices d
			LEFT JOIN workspace_sync_cursors c
				ON c.user_id = d.user_id AND c.device_id = d.id
			WHERE d.user_id = ?
			ORDER BY d.created_at DESC
			LIMIT 100
		`).bind(user.id).all();
		return json(200, {
			devices: (result.results || []).map(item => ({
				id: item.id,
				deviceName: item.device_name,
				clientType: item.client_type,
				status: item.status,
				createdAt: item.created_at,
				lastSeenAt: item.last_seen_at,
				revokedAt: item.revoked_at,
				cursor: {
					uploadedGlobalVersion: item.uploaded_global_version ?? 0,
					downloadedGlobalVersion: item.downloaded_global_version ?? 0
				}
			}))
		});
	} catch {
		return json(503, { error: "sync_device_list_unavailable" });
	}
}

async function revokeSyncDevice(request, env, user) {
	const parsed = await readJson(request);
	if (!parsed.ok) return parsed.response;
	const { deviceId } = parsed.body;
	if (!validString(deviceId, 64)) return json(400, { error: "invalid_device_id" });
	const now = Math.floor(Date.now() / 1000);
	try {
		const result = await env.DB.prepare(`
			UPDATE workspace_sync_devices
			SET status = 'revoked', revoked_at = ?
			WHERE id = ? AND user_id = ? AND status = 'active'
		`).bind(now, deviceId, user.id).run();
		if (!result.meta?.changes) return json(404, { error: "sync_device_not_available" });
		return json(200, { id: deviceId, status: "revoked", revokedAt: now });
	} catch {
		return json(503, { error: "sync_device_revocation_failed" });
	}
}

const MCP_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2024-11-05"]);

function mcpResult(id, result) {
	return json(200, { jsonrpc: "2.0", id, result });
}

function mcpError(id, code, message) {
	return json(200, { jsonrpc: "2.0", id, error: { code, message } });
}


async function getSyncPreferences(env, user) {
	try {
		const row = await env.DB.prepare(`
			SELECT enabled, scope_json, consent_version, enabled_at, updated_at
			FROM workspace_sync_preferences WHERE user_id = ? LIMIT 1
		`).bind(user.id).first();
		return json(200, {
			preferences: row ? {
				enabled: Boolean(row.enabled),
				scope: JSON.parse(row.scope_json),
				consentVersion: row.consent_version,
				enabledAt: row.enabled_at,
				updatedAt: row.updated_at
			} : {
				enabled: false,
				scope: [],
				consentVersion: null,
				enabledAt: null,
				updatedAt: null
			}
		});
	} catch {
		return json(503, { error: "sync_preferences_unavailable" });
	}
}

async function updateSyncPreferences(request, env, user) {
	const parsed = await readJson(request);
	if (!parsed.ok) return parsed.response;
	const { enabled, scope, consentVersion } = parsed.body;
	if (typeof enabled !== "boolean") return json(400, { error: "invalid_enabled" });
	const normalizedScope = normalizeSyncScope(scope);
	if (enabled && (!normalizedScope || !validString(consentVersion, 40))) {
		return json(400, { error: "invalid_scope_or_consent" });
	}
	const now = Math.floor(Date.now() / 1000);
	try {
		await env.DB.prepare(`
			INSERT INTO workspace_sync_preferences
				(user_id, enabled, scope_json, consent_version, enabled_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(user_id) DO UPDATE SET
				enabled = excluded.enabled,
				scope_json = excluded.scope_json,
				consent_version = excluded.consent_version,
				enabled_at = CASE WHEN excluded.enabled = 1
					THEN COALESCE(workspace_sync_preferences.enabled_at, excluded.enabled_at)
					ELSE NULL END,
				updated_at = excluded.updated_at
		`).bind(
			user.id,
			enabled ? 1 : 0,
			JSON.stringify(enabled ? normalizedScope : { version: 1, mode: "selected", projects: [], memories: [] }),
			enabled ? consentVersion.trim() : null,
			enabled ? now : null,
			now
		).run();
		return getSyncPreferences(env, user);
	} catch {
		return json(503, { error: "sync_preferences_update_failed" });
	}
}

async function handleMcp(request, env) {
	if (request.method !== "POST") {
		return new Response(null, { status: 405, headers: { ...JSON_HEADERS, Allow: "POST" } });
	}
	const auth = await authenticateCredential(request, env);
	if (!auth.ok) return auth.response;
	const parsed = await readJson(request);
	if (!parsed.ok) return parsed.response;
	const message = parsed.body;
	if (message.jsonrpc !== "2.0" || typeof message.method !== "string" ||
		(message.id !== undefined && !(typeof message.id === "string" || (typeof message.id === "number" && Number.isFinite(message.id))))) {
		return mcpError(message.id ?? null, -32600, "Invalid Request");
	}
	if (message.id === undefined) {
		return new Response(null, { status: 202, headers: { "Cache-Control": "no-store" } });
	}
	if (message.method === "initialize") {
		const requestedVersion = message.params?.protocolVersion;
		const protocolVersion = MCP_PROTOCOL_VERSIONS.has(requestedVersion) ? requestedVersion : "2025-03-26";
		return mcpResult(message.id, {
			protocolVersion,
			capabilities: { tools: { listChanged: false } },
			serverInfo: { name: "pmm-cloud-gateway", version: "0.1.0" },
			instructions: "PMM MCP Gateway. Available tools will appear after data-source integration is configured."
		});
	}
	if (message.method === "ping") return mcpResult(message.id, {});
	if (message.method === "tools/list") return mcpResult(message.id, { tools: [] });
	if (message.method === "tools/call") return mcpError(message.id, -32601, "No MCP tools are registered yet.");
	return mcpError(message.id, -32601, "Method not found");
}
async function handleRequest(request, env) {
		const url = new URL(request.url);

		if (request.method === "GET" && url.pathname === "/health") {
			return json(200, {
				name: "PMM Cloud Gateway",
				status: "mcp-foundation",
				ready: false,
				capabilities: ["supabase-jwt-verification", "pairing-session-creation", "pairing-approval", "single-use-credential-exchange", "credential-validation", "credential-listing", "credential-revocation", "sync-preferences", "sync-device-registration", "sync-device-listing", "sync-device-revocation", "authenticated-mcp-json-rpc", "mcp-initialize", "mcp-ping", "mcp-tools-list"],
				reason: "MCP JSON-RPC foundation is available; tool execution and data-source integration are not implemented yet."
			});
		}

		if (url.pathname === "/mcp") return handleMcp(request, env);

		if (url.pathname === "/v1/session" && request.method === "GET") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return json(200, { authenticated: true, user: auth.user });
		}


		
		if (url.pathname === "/v1/sync/preferences" && request.method === "GET") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return getSyncPreferences(env, auth.user);
		}

		if (url.pathname === "/v1/sync/preferences" && request.method === "POST") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return updateSyncPreferences(request, env, auth.user);
		}

		if (url.pathname === "/v1/sync/devices" && request.method === "GET") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return listSyncDevices(env, auth.user);
		}

		if (url.pathname === "/v1/sync/devices" && request.method === "POST") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return registerSyncDevice(request, env, auth.user);
		}

		if (url.pathname === "/v1/sync/devices/revoke" && request.method === "POST") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return revokeSyncDevice(request, env, auth.user);
		}

		if (url.pathname === "/v1/credentials" && request.method === "GET") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return listCredentials(env, auth.user);
		}

		if (url.pathname === "/v1/credentials/revoke" && request.method === "POST") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return revokeCredential(request, env, auth.user);
		}

		if (url.pathname === "/v1/credential" && request.method === "GET") {
			const auth = await authenticateCredential(request, env);
			if (!auth.ok) return auth.response;
			return json(200, {
				authenticated: true,
				client: { name: auth.credential.clientName, type: auth.credential.clientType },
				scope: auth.credential.scope,
				permissions: auth.credential.permissions,
				expiresAt: auth.credential.expiresAt
			});
		}

		if (url.pathname === "/v1/pairings" && request.method === "GET") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return listPairings(env, auth.user);
		}

		if (url.pathname === "/v1/pairings" && request.method === "POST") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return createPairing(request, env, auth.user);
		}

		if (url.pathname === "/v1/pairings/approve" && request.method === "POST") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return approvePairing(request, env, auth.user);
		}

		if (url.pathname === "/v1/pairings/exchange" && request.method === "POST") {
			return exchangePairing(request, env);
		}

		if (url.pathname.startsWith("/v1/")) {
			return json(501, { error: "not_implemented", message: "This Cloud Gateway route is not available yet." });
		}
		return json(404, { error: "not_found" });
}

export default {
	async fetch(request, env) {
		if (request.method === "OPTIONS") return handlePreflight(request, env);
		const response = await handleRequest(request, env);
		return applyCors(response, request, env);
	}
};

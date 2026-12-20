import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "workspace.json");
const HOST = "127.0.0.1";
const PORT = Number(process.env.PMM_BRIDGE_PORT || 8787);
const ALLOWED_FORWARDED_HOST = (process.env.PMM_ALLOWED_HOST || "").trim().toLowerCase();
const MAX_BODY = 25 * 1024 * 1024;
const ALLOWED_ORIGINS = new Set((process.env.PMM_ALLOWED_ORIGIN || "https://pythoncoder6913.github.io").split(",").map((value) => value.trim()).filter(Boolean));
const PROTOCOL_VERSION = "2025-03-26";
const syncToken = process.env.PMM_SYNC_TOKEN || crypto.randomBytes(32).toString("base64url");
let workspace = { projects: [], folders: [], memories: [], connections: [] };
let connectionTokens = new Map();

function hash(value) {
	return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

function equalSecret(left, right) {
	const a = Buffer.from(String(left || ""));
	const b = Buffer.from(String(right || ""));
	return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function bearer(request) {
	return /^Bearer\s+(.+)$/i.exec(request.headers.authorization || "")?.[1] || "";
}

function cors(origin) {
	if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
	return {
		"Access-Control-Allow-Origin": origin,
		"Vary": "Origin",
		"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
		"Access-Control-Allow-Headers": "Authorization, Content-Type",
		"Access-Control-Allow-Private-Network": "true"
	};
}

function send(response, status, value, headers = {}) {
	response.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
		"X-Content-Type-Options": "nosniff",
		...headers
	});
	response.end(value === null ? "" : JSON.stringify(value));
}

async function readBody(request) {
	const chunks = [];
	let size = 0;
	for await (const chunk of request) {
		size += chunk.length;
		if (size > MAX_BODY) throw new Error("Request body exceeds the 25 MB limit.");
		chunks.push(chunk);
	}
	return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

async function persist() {
	await fs.mkdir(DATA_DIR, { recursive: true });
	const temporary = DATA_FILE + ".tmp";
	await fs.writeFile(temporary, JSON.stringify(workspace, null, 2), { mode: 0o600 });
	await fs.rename(temporary, DATA_FILE);
}

async function load() {
	try {
		const saved = JSON.parse(await fs.readFile(DATA_FILE, "utf8"));
		workspace = {
			projects: Array.isArray(saved.projects) ? saved.projects : [],
			folders: Array.isArray(saved.folders) ? saved.folders : [],
			memories: Array.isArray(saved.memories) ? saved.memories : [],
			connections: Array.isArray(saved.connections) ? saved.connections : []
		};
		connectionTokens = new Map(workspace.connections.filter((item) => item.tokenHash).map((item) => [item.id, item.tokenHash]));
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
	}
}

function rpcError(id, code, message) {
	return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function normalized(value) {
	return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function permittedMemories(connection) {
	const projects = new Set(workspace.projects.map((item) => item.id));
	const projectIds = new Set(connection.projectIds || []);
	const memoryIds = new Set(connection.memoryIds || []);
	return workspace.memories.filter((memory) => {
		if (connection.scopeMode === "projects") return projectIds.has(memory.projectId) && projects.has(memory.projectId);
		if (connection.scopeMode === "memories") return memoryIds.has(memory.id);
		return projects.has(memory.projectId);
	});
}

function formatMemory(memory) {
	return {
		id: memory.id,
		projectId: memory.projectId,
		projectName: workspace.projects.find((item) => item.id === memory.projectId)?.name || "Unknown Project",
		title: memory.title || "",
		description: memory.description || "",
		content: String(memory.content || "").slice(0, 12000),
		folderId: memory.folderId || "",
		updatedAt: memory.updatedAt || null
	};
}

const TOOLS = [
	{
		name: "search_memories",
		description: "Search PMM memories within this connection's approved scope.",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", minLength: 1 },
				limit: { type: "integer", minimum: 1, maximum: 20 }
			},
			required: ["query"],
			additionalProperties: false
		}
	},
	{
		name: "get_memory",
		description: "Read one PMM memory by ID within this connection's approved scope.",
		inputSchema: {
			type: "object",
			properties: { memoryId: { type: "string", minLength: 1 } },
			required: ["memoryId"],
			additionalProperties: false
		}
	}
];

async function callTool(connection, name, args) {
	if (!connection.permissions?.read) throw new Error("This connection does not have Read permission.");
	if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be an object.");
	const memories = permittedMemories(connection);

	if (name === "search_memories") {
		if (typeof args.query !== "string" || !args.query.trim()) throw new Error("query is required.");
		if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 20)) {
			throw new Error("limit must be an integer between 1 and 20.");
		}
		const terms = [...new Set(normalized(args.query).split(/[^a-z0-9]+/).filter((term) => term.length > 1))];
		if (!terms.length) throw new Error("query must contain searchable words.");
		const limit = Math.min(20, Number(connection.topK) || 5, args.limit || 20);
		return memories.map((memory) => {
			const title = normalized(memory.title);
			const description = normalized(memory.description);
			const content = normalized(memory.content);
			let score = 0;
			for (const term of terms) {
				if (title.includes(term)) score += 6;
				if (description.includes(term)) score += 3;
				if (content.includes(term)) score += 1;
			}
			return { memory, score };
		}).filter((item) => item.score > 0)
			.sort((a, b) => b.score - a.score || String(b.memory.updatedAt || "").localeCompare(String(a.memory.updatedAt || "")))
			.slice(0, limit)
			.map((item) => formatMemory(item.memory));
	}

	if (name === "get_memory") {
		if (typeof args.memoryId !== "string" || !args.memoryId) throw new Error("memoryId is required.");
		const memory = memories.find((item) => item.id === args.memoryId);
		if (!memory) throw new Error("Memory was not found within this connection's permitted scope.");
		return formatMemory(memory);
	}
	throw new Error("Unknown tool: " + name);
}

async function handleMcp(connection, message) {
	if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
		return rpcError(message?.id, -32600, "Invalid JSON-RPC request.");
	}
	const notification = !Object.prototype.hasOwnProperty.call(message, "id");
	const id = message.id;
	if (notification && message.method !== "notifications/initialized") return null;
	const params = message.params && typeof message.params === "object" && !Array.isArray(message.params) ? message.params : {};

	switch (message.method) {
		case "initialize":
			return {
				jsonrpc: "2.0", id,
				result: {
					protocolVersion: PROTOCOL_VERSION,
					capabilities: { tools: { listChanged: false } },
					serverInfo: { name: "Project Memory Module Local Bridge", version: "0.1.0" },
					instructions: "This bridge currently provides read-only PMM memory tools."
				}
			};
		case "notifications/initialized":
			return null;
		case "ping":
			return notification ? null : { jsonrpc: "2.0", id, result: {} };
		case "tools/list":
			return notification ? null : { jsonrpc: "2.0", id, result: { tools: TOOLS } };
		case "tools/call":
			if (notification) return null;
			try {
				const result = await callTool(connection, params.name, params.arguments || {});
				return {
					jsonrpc: "2.0", id,
					result: {
						content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
						structuredContent: Array.isArray(result) ? { memories: result } : result,
						isError: false
					}
				};
			} catch (error) {
				return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: error.message || "Tool execution failed." }], isError: true } };
			}
		default:
			return notification ? null : rpcError(id, -32601, "Method not found: " + message.method);
	}
}

await load();

const server = http.createServer(async (request, response) => {
	const origin = request.headers.origin || "";
	console.log("[request]", request.method, request.url, "| host:", request.headers.host || "(none)", "| origin:", origin || "(none)");
	const headers = cors(origin);
	if (origin && !ALLOWED_ORIGINS.has(origin)) {
		send(response, 403, { error: "Origin is not allowed." });
		return;
	}
	if (request.method === "OPTIONS") {
		if (!headers["Access-Control-Allow-Origin"]) {
			send(response, 403, { error: "CORS origin is not allowed." });
			return;
		}
		response.writeHead(204, headers);
		response.end();
		return;
	}

	const requestHost = (request.headers.host || "").toLowerCase();
	const expectedHosts = ["127.0.0.1:" + PORT, "localhost:" + PORT];
	const forwardedHostAllowed = Boolean(ALLOWED_FORWARDED_HOST) && requestHost === ALLOWED_FORWARDED_HOST;
	if (!expectedHosts.includes(requestHost) && !forwardedHostAllowed) {
		send(response, 421, { error: "Unexpected Host header. For Codespaces forwarding, set PMM_ALLOWED_HOST to the exact forwarded hostname." });
		return;
	}

	const url = new URL(request.url || "/", "http://127.0.0.1:" + PORT);
	if (request.method === "GET" && url.pathname === "/health") {
		send(response, 200, { name: "PMM Local MCP Bridge", status: "ready", protocol: PROTOCOL_VERSION }, headers);
		return;
	}

	if (request.method === "POST" && url.pathname === "/sync") {
		if (!equalSecret(bearer(request), syncToken)) {
			send(response, 401, { error: "Invalid bridge sync token." }, headers);
			return;
		}
		try {
			const body = await readBody(request);
			const source = body.workspace;
			if (!source || !Array.isArray(source.projects) || !Array.isArray(source.memories) || !Array.isArray(source.folders)) {
				send(response, 400, { error: "Workspace must contain projects, folders and memories arrays." }, headers);
				return;
			}
			const issuedTokens = {};
			const tokenHashes = new Map();
			const connections = (Array.isArray(body.connections) ? body.connections : []).filter((item) => (
				item && typeof item.id === "string" && item.id && typeof item.name === "string" && item.permissions?.read === true
			)).map((item) => {
				const rawToken = crypto.randomBytes(32).toString("base64url");
				issuedTokens[item.id] = rawToken;
				tokenHashes.set(item.id, hash(rawToken));
				return {
					id: item.id,
					name: item.name.slice(0, 120),
					scopeMode: ["all", "projects", "memories"].includes(item.scopeMode) ? item.scopeMode : "all",
					projectIds: Array.isArray(item.projectIds) ? item.projectIds.filter((id) => typeof id === "string") : [],
					memoryIds: Array.isArray(item.memoryIds) ? item.memoryIds.filter((id) => typeof id === "string") : [],
					topK: Math.max(1, Math.min(20, Number(item.topK) || 5)),
					permissions: { read: true },
					tokenHash: tokenHashes.get(item.id)
				};
			});
			workspace = { projects: source.projects, folders: source.folders, memories: source.memories, connections };
			connectionTokens = tokenHashes;
			await persist();
			send(response, 200, {
				synced: true,
				connectionTokens: issuedTokens,
				counts: { projects: workspace.projects.length, folders: workspace.folders.length, memories: workspace.memories.length, connections: connections.length }
			}, headers);
		} catch (error) {
			send(response, 400, { error: error.message || "Sync failed." }, headers);
		}
		return;
	}

	const match = /^\/mcp\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
	if (request.method === "GET" && match) {
		response.writeHead(405, { "Allow": "POST", "Cache-Control": "no-store", ...headers });
		response.end();
		return;
	}
	if (request.method === "POST" && match) {
		const connectionId = match[1];
		const connection = workspace.connections.find((item) => item.id === connectionId);
		if (!connection || !equalSecret(hash(bearer(request)), connectionTokens.get(connectionId) || "")) {
			send(response, 401, { error: "Invalid or revoked connection token." }, headers);
			return;
		}
		try {
			const body = await readBody(request);
			if (Array.isArray(body)) {
				if (!body.length) {
					send(response, 400, { error: "Empty JSON-RPC batch." }, headers);
					return;
				}
				const results = await Promise.all(body.map((item) => handleMcp(connection, item)));
				const filtered = results.filter((item) => item !== null);
				if (!filtered.length) {
					response.writeHead(202, { "Cache-Control": "no-store", ...headers });
					response.end();
				} else send(response, 200, filtered, headers);
				return;
			}
			const result = await handleMcp(connection, body);
			if (result === null) {
				response.writeHead(202, { "Cache-Control": "no-store", ...headers });
				response.end();
			} else send(response, 200, result, headers);
		} catch (error) {
			send(response, 400, { error: error.message || "Invalid MCP request." }, headers);
		}
		return;
	}

	send(response, 404, { error: "Not found." }, headers);
});

server.listen(PORT, HOST, () => {
	console.log("PMM Local MCP Bridge listening on http://" + HOST + ":" + PORT);
	console.log("Sync token (keep private): " + syncToken);
	console.log("Allowed browser origins: " + Array.from(ALLOWED_ORIGINS).join(", "));
	console.log("Workspace file: " + DATA_FILE);
});

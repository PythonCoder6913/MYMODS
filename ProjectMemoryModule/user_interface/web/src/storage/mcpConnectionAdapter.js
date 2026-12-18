import {
	retrieveConnectionMemories,
	getConnectionMemory,
	changeConnectionMemory
} from "./connectionAccessService";

export const MCP_PROTOCOL_VERSION = "2025-03-26";

const TOOL_DEFINITIONS = [
	{
		name: "search_memories",
		description: "Search PMM memories that are within this connection's approved scope.",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", minLength: 1, description: "The topic or terms to search for." },
				limit: { type: "integer", minimum: 1, maximum: 20, description: "Maximum number of results, capped by the connection setting." }
			},
			required: ["query"],
			additionalProperties: false
		}
	},
	{
		name: "get_memory",
		description: "Read one memory by ID, only if it is within this connection's approved scope.",
		inputSchema: {
			type: "object",
			properties: { memoryId: { type: "string", minLength: 1 } },
			required: ["memoryId"],
			additionalProperties: false
		}
	},
	{
		name: "create_memory",
		description: "Create a memory in a permitted Project. Requires Change permission.",
		inputSchema: {
			type: "object",
			properties: {
				projectId: { type: "string", minLength: 1 },
				title: { type: "string", minLength: 1 },
				description: { type: "string" },
				content: { type: "string" },
				folderId: { type: "string" }
			},
			required: ["projectId", "title", "content"],
			additionalProperties: false
		}
	},
	{
		name: "delete_memory",
		description: "Delete an existing permitted memory. Requires Change permission.",
		inputSchema: {
			type: "object",
			properties: { memoryId: { type: "string", minLength: 1 } },
			required: ["memoryId"],
			additionalProperties: false
		}
	},
	{
		name: "update_memory",
		description: "Update an existing permitted memory. Requires Change permission.",
		inputSchema: {
			type: "object",
			properties: {
				memoryId: { type: "string", minLength: 1 },
				changes: {
					type: "object",
					properties: {
						title: { type: "string", minLength: 1 },
						description: { type: "string" },
						content: { type: "string" },
						folderId: { type: "string" }
					},
					minProperties: 1,
					additionalProperties: false
				}
			},
			required: ["memoryId", "changes"],
			additionalProperties: false
		}
	}
];

function rpcError(id, code, message, data) {
	return {
		jsonrpc: "2.0",
		id: id ?? null,
		error: { code, message, ...(data === undefined ? {} : { data }) }
	};
}

function rpcResult(id, result) {
	return { jsonrpc: "2.0", id, result };
}

function textResult(value, structuredContent = value) {
	return {
		content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
		structuredContent
	};
}

function validateArguments(name, args) {
	if (!args || typeof args !== "object" || Array.isArray(args)) {
		throw new Error("Tool arguments must be an object.");
	}
	if (name === "search_memories" && (typeof args.query !== "string" || !args.query.trim())) {
		throw new Error("query must be a non-empty string.");
	}
	if (name === "get_memory" && (typeof args.memoryId !== "string" || !args.memoryId.trim())) {
		throw new Error("memoryId must be a non-empty string.");
	}
	if (name === "delete_memory" && (typeof args.memoryId !== "string" || !args.memoryId.trim())) {
		throw new Error("memoryId must be a non-empty string.");
	}
	if (name === "search_memories" && args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 20)) {
		throw new Error("limit must be an integer between 1 and 20.");
	}
	if (name === "create_memory") {
		if (typeof args.projectId !== "string" || !args.projectId.trim()) throw new Error("projectId is required.");
		if (typeof args.title !== "string" || !args.title.trim()) throw new Error("title is required.");
		if (typeof args.content !== "string") throw new Error("content must be a string.");
	}
	if (name === "update_memory") {
		if (typeof args.memoryId !== "string" || !args.memoryId.trim()) throw new Error("memoryId is required.");
		if (!args.changes || typeof args.changes !== "object" || Array.isArray(args.changes) || !Object.keys(args.changes).length) {
			throw new Error("changes must contain at least one field.");
		}
		const allowed = new Set(["title", "description", "content", "folderId"]);
		for (const key of Object.keys(args.changes)) {
			if (!allowed.has(key)) throw new Error("Unsupported update field: " + key);
		}
		if (Object.hasOwn(args.changes, "title") && (typeof args.changes.title !== "string" || !args.changes.title.trim())) {
			throw new Error("title must be a non-empty string.");
		}
		for (const key of ["description", "content", "folderId"]) {
			if (Object.hasOwn(args.changes, key) && typeof args.changes[key] !== "string") {
				throw new Error(key + " must be a string.");
			}
		}
	}
}

async function invokeTool(connectionId, name, args) {
	validateArguments(name, args);
	if (name === "search_memories") {
		return retrieveConnectionMemories(connectionId, args.query, { limit: args.limit });
	}
	if (name === "get_memory") {
		return getConnectionMemory(connectionId, args.memoryId);
	}
	if (name === "delete_memory") {
		return changeConnectionMemory(connectionId, "delete", args);
	}
	if (name === "create_memory") {
		return changeConnectionMemory(connectionId, "create", args);
	}
	if (name === "update_memory") {
		return changeConnectionMemory(connectionId, "update", args);
	}
	throw new Error("Unknown tool: " + name);
}

export function createMcpConnectionAdapter({ connectionId }) {
	if (!connectionId || typeof connectionId !== "string") {
		throw new Error("A saved PMM connection ID is required.");
	}

	let initialized = false;
	let negotiatedVersion = MCP_PROTOCOL_VERSION;

	async function handleRequest(message) {
		if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0") {
			return rpcError(null, -32600, "Invalid JSON-RPC request.");
		}
		const isNotification = !Object.prototype.hasOwnProperty.call(message, "id");
		const id = message.id;
		if (isNotification && typeof message.method !== "string") return null;
		if (typeof message.method !== "string") return rpcError(id, -32600, "Request method is required.");
		const params = message.params && typeof message.params === "object" && !Array.isArray(message.params) ? message.params : {};

		try {
			switch (message.method) {
				case "initialize": {
					const requested = params.protocolVersion;
					negotiatedVersion = requested === MCP_PROTOCOL_VERSION ? requested : MCP_PROTOCOL_VERSION;
					initialized = true;
					return rpcResult(id, {
						protocolVersion: negotiatedVersion,
						capabilities: { tools: { listChanged: false } },
						serverInfo: { name: "Project Memory Module", version: "0.1.0" },
						instructions: "Use search_memories to retrieve relevant PMM memories. Access is restricted by the saved connection scope and permissions."
					});
				}
				case "notifications/initialized":
					initialized = true;
					return null;
				case "ping":
					return isNotification ? null : rpcResult(id, {});
				case "tools/list":
					if (!initialized) return rpcError(id, -32002, "MCP session is not initialized.");
					return rpcResult(id, { tools: TOOL_DEFINITIONS });
				case "tools/call": {
					if (!initialized) return rpcError(id, -32002, "MCP session is not initialized.");
					const name = params.name;
					if (typeof name !== "string") return rpcError(id, -32602, "Tool name is required.");
					try {
						const result = await invokeTool(connectionId, name, params.arguments || {});
						return rpcResult(id, {
							content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
							structuredContent: Array.isArray(result) ? { memories: result } : result,
							isError: false
						});
					} catch (toolError) {
						return rpcResult(id, {
							content: [{ type: "text", text: toolError.message || "Tool execution failed." }],
							isError: true
						});
					}
				}
				default:
					return isNotification ? null : rpcError(id, -32601, "Method not found: " + message.method);
			}
		} catch (error) {
			return isNotification ? null : rpcError(id, -32603, error.message || "Internal error.");
		}
	}

	return {
		protocol: "mcp",
		connectionId,
		get initialized() { return initialized; },
		handleRequest,
		async handleBatch(messages) {
			if (!Array.isArray(messages) || messages.length === 0) return rpcError(null, -32600, "Invalid JSON-RPC batch.");
			const results = await Promise.all(messages.map(handleRequest));
			return results.filter((result) => result !== null);
		}
	};
}

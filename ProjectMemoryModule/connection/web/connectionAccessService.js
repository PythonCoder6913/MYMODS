import { getConnectionById } from "./connectionRepository";
import { projectRepository } from "../../storage/web/projectRepository";
import { memoryRepository } from "../../storage/web/memoryRepository";

function normalizeText(value) {
	return String(value || "")
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase();
}

function tokenize(value) {
	return [...new Set(
		normalizeText(value)
			.split(/[^a-z0-9]+/)
			.filter((token) => token.length > 1)
	)];
}

function scoreMemory(memory, query, queryTokens) {
	const title = normalizeText(memory.title);
	const description = normalizeText(memory.description);
	const content = normalizeText(memory.content);
	const normalizedQuery = normalizeText(query).trim();
	let score = 0;

	for (const token of queryTokens) {
		if (title.includes(token)) score += 6;
		if (description.includes(token)) score += 3;
		if (content.includes(token)) score += 1;
	}

	if (normalizedQuery && title.includes(normalizedQuery)) score += 12;
	else if (normalizedQuery && description.includes(normalizedQuery)) score += 6;
	else if (normalizedQuery && content.includes(normalizedQuery)) score += 3;

	return score;
}

function assertConnectionReadAccess(connection) {
	if (!connection) throw new Error("Connection was not found.");
	if (!connection.permissions?.read) {
		throw new Error("This connection does not have Read permission.");
	}
	if (!["all", "projects", "memories"].includes(connection.scopeMode)) {
		throw new Error("The connection has an invalid access scope.");
	}
	if (connection.scopeMode === "projects" && !connection.projectIds?.length) {
		throw new Error("This connection has no permitted Projects.");
	}
	if (connection.scopeMode === "memories" && !connection.memoryIds?.length) {
		throw new Error("This connection has no permitted Memories.");
	}
}

export async function retrieveConnectionMemories(connectionId, query, options = {}) {
	const connection = await getConnectionById(connectionId);
	assertConnectionReadAccess(connection);

	const searchQuery = String(query || "").trim();
	if (!searchQuery) throw new Error("A search query is required.");

	const queryTokens = tokenize(searchQuery);
	if (!queryTokens.length) throw new Error("The search query must contain searchable words.");

	const configuredLimit = Number(connection.topK) || 5;
	const requestedLimit = Number(options.limit) || configuredLimit;
	const limit = Math.max(1, Math.min(20, configuredLimit, requestedLimit));

	const projects = await projectRepository.getAll();
	let allowedProjectIds = null;

	if (connection.scopeMode === "projects") {
		const selected = new Set(connection.projectIds || []);
		allowedProjectIds = new Set(projects.filter((project) => selected.has(project.id)).map((project) => project.id));
	} else if (connection.scopeMode === "memories") {
		const selectedMemoryIds = new Set(connection.memoryIds || []);
		const groups = await Promise.all(projects.map(async (project) => ({
			projectId: project.id,
			memories: await memoryRepository.getAllMemories(project.id)
		})));
		const candidates = groups.flatMap((group) => group.memories)
			.filter((memory) => selectedMemoryIds.has(memory.id));
		return rankAndLimit(candidates, projects, searchQuery, queryTokens, limit);
	}

	const searchableProjects = allowedProjectIds
		? projects.filter((project) => allowedProjectIds.has(project.id))
		: projects;

	const groups = await Promise.all(searchableProjects.map(async (project) => ({
		projectId: project.id,
		memories: await memoryRepository.getAllMemories(project.id)
	})));

	const candidates = groups.flatMap((group) => group.memories);
	return rankAndLimit(candidates, projects, searchQuery, queryTokens, limit);
}

function rankAndLimit(memories, projects, query, queryTokens, limit) {
	const projectNames = new Map(projects.map((project) => [project.id, project.name]));
	return memories
		.map((memory) => ({
			memory,
			score: scoreMemory(memory, query, queryTokens)
		}))
		.filter((item) => item.score > 0)
		.sort((a, b) => b.score - a.score || String(b.memory.updatedAt || "").localeCompare(String(a.memory.updatedAt || "")))
		.slice(0, limit)
		.map(({ memory, score }) => ({
			id: memory.id,
			projectId: memory.projectId,
			projectName: projectNames.get(memory.projectId) || "Unknown Project",
			title: memory.title,
			description: memory.description || "",
			content: String(memory.content || "").slice(0, 12000),
			folderId: memory.folderId || "",
			updatedAt: memory.updatedAt || null,
			relevanceScore: score
		}));
}

export async function buildConnectionMemoryContext(connectionId, query, options = {}) {
	const connection = await getConnectionById(connectionId);
	if (connection?.retrievalMode === "manual" && options.automatic === true) {
		return { connectionId, query, memories: [], skipped: true, reason: "manual_retrieval_only" };
	}

	const memories = await retrieveConnectionMemories(connectionId, query, options);
	return {
		connectionId,
		query: String(query || "").trim(),
		retrievedAt: new Date().toISOString(),
		memories
	};
}


export async function getConnectionMemory(connectionId, memoryId) {
	const connection = await getConnectionById(connectionId);
	assertConnectionReadAccess(connection);
	const memory = await findPermittedMemory(connection, memoryId);
	const projects = await projectRepository.getAll();
	return {
		id: memory.id,
		projectId: memory.projectId,
		projectName: projects.find((project) => project.id === memory.projectId)?.name || "Unknown Project",
		title: memory.title,
		description: memory.description || "",
		content: String(memory.content || "").slice(0, 12000),
		folderId: memory.folderId || "",
		updatedAt: memory.updatedAt || null
	};
}

function assertConnectionChangeAccess(connection) {
	if (!connection) throw new Error("Connection was not found.");
	if (!connection.permissions?.change) {
		throw new Error("This connection does not have Change permission.");
	}
	if (!["all", "projects", "memories"].includes(connection.scopeMode)) {
		throw new Error("The connection has an invalid access scope.");
	}
}

async function findPermittedMemory(connection, memoryId) {
	if (!memoryId) throw new Error("Memory ID is required.");
	if (connection.scopeMode === "memories" && !(connection.memoryIds || []).includes(memoryId)) {
		throw new Error("This Memory is outside the connection's permitted scope.");
	}

	const projects = await projectRepository.getAll();
	const allowedProjects = connection.scopeMode === "projects"
		? projects.filter((project) => (connection.projectIds || []).includes(project.id))
		: projects;

	for (const project of allowedProjects) {
		const memories = await memoryRepository.getAllMemories(project.id);
		const memory = memories.find((item) => item.id === memoryId);
		if (memory) return memory;
	}
	throw new Error("Memory was not found within the connection's permitted scope.");
}

export async function changeConnectionMemory(connectionId, operation, payload = {}) {
	const connection = await getConnectionById(connectionId);
	assertConnectionChangeAccess(connection);

	if (operation === "create") {
		if (connection.scopeMode === "memories") {
			throw new Error("A connection scoped to selected Memories cannot create new Memories.");
		}
		const projectId = payload.projectId;
		const projects = await projectRepository.getAll();
		const project = projects.find((item) => item.id === projectId);
		if (!project) throw new Error("Target Project does not exist.");
		if (connection.scopeMode === "projects" && !(connection.projectIds || []).includes(projectId)) {
			throw new Error("Target Project is outside the connection's permitted scope.");
		}
		return memoryRepository.createMemory(projectId, {
			title: payload.title,
			description: payload.description,
			content: payload.content,
			folderId: payload.folderId || ""
		});
	}

	if (operation === "update") {
		const existing = await findPermittedMemory(connection, payload.memoryId);
		return memoryRepository.updateMemory(existing.projectId, existing.id, payload.changes || {});
	}

	if (operation === "delete") {
		const existing = await findPermittedMemory(connection, payload.memoryId);
		await memoryRepository.deleteMemory(existing.projectId, existing.id);
		return { deleted: true, memoryId: existing.id };
	}

	throw new Error("Unsupported Memory change operation.");
}

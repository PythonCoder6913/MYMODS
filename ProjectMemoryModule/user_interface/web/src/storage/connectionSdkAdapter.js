import {
	buildConnectionMemoryContext,
	retrieveConnectionMemories,
	getConnectionMemory,
	changeConnectionMemory
} from "./connectionAccessService";

export function createPmmConnectionSdk({ connectionId }) {
	if (!connectionId || typeof connectionId !== "string") {
		throw new Error("A saved PMM connection ID is required.");
	}

	return Object.freeze({
		connectionId,
		async getRelevantMemories(query, options = {}) {
			return buildConnectionMemoryContext(connectionId, query, {
				...options,
				automatic: options.automatic !== false
			});
		},
		async searchMemories(query, options = {}) {
			return retrieveConnectionMemories(connectionId, query, options);
		},
		async getMemory(memoryId) {
			return getConnectionMemory(connectionId, memoryId);
		},
		async createMemory(input) {
			return changeConnectionMemory(connectionId, "create", input);
		},
		async updateMemory(memoryId, changes) {
			return changeConnectionMemory(connectionId, "update", { memoryId, changes });
		},
		async deleteMemory(memoryId) {
			return changeConnectionMemory(connectionId, "delete", { memoryId });
		}
	});
}

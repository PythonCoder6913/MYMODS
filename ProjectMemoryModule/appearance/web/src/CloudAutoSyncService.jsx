import { useEffect } from "react";
import { cloudFetch } from "../../../connection/web/cloud/supabaseClient";
import { projectRepository } from "../../../storage/web/projectRepository";
import { memoryRepository } from "../../../storage/web/memoryRepository";

function scopeWorkspace(projects, folders, memories, scope) {
	if (scope?.mode !== "selected") return { projects, folders, memories };
	const selectedMemories = memories.filter(memory =>
		scope.projects?.includes(memory.projectId) || scope.memories?.includes(memory.id)
	);
	const projectIds = new Set([
		...(scope.projects || []),
		...selectedMemories.map(memory => memory.projectId)
	]);
	return {
		projects: projects.filter(project => projectIds.has(project.id)),
		folders: folders.filter(folder => projectIds.has(folder.projectId) &&
			(scope.projects?.includes(folder.projectId) || selectedMemories.some(memory => memory.folderId === folder.id))),
		memories: selectedMemories
	};
}

async function uploadCurrentWorkspace(scope) {
	const projects = await projectRepository.getAll();
	const groups = await Promise.all(projects.map(async project => {
		const [folders, memories] = await Promise.all([
			memoryRepository.getAllFolders(project.id),
			memoryRepository.getAllMemories(project.id)
		]);
		return { folders, memories };
	}));
	const workspace = scopeWorkspace(
		projects,
		groups.flatMap(group => group.folders),
		groups.flatMap(group => group.memories),
		scope
	);
	return cloudFetch("/v1/sync/snapshot", {
		method: "POST",
		body: JSON.stringify({ workspace })
	});
}

export default function CloudAutoSyncService() {
	useEffect(() => {
		let enabled = false;
		let scope = null;
		let timer = null;
		let disposed = false;
		let syncing = false;
		let pending = false;

		async function refreshPreferences() {
			try {
				const result = await cloudFetch("/v1/sync/preferences");
				if (disposed) return;
				enabled = Boolean(result.preferences?.enabled);
				scope = result.preferences?.scope || null;
				if (enabled) scheduleSync();
			} catch {
				enabled = false;
				scope = null;
			}
		}

		function scheduleSync() {
			if (!enabled || disposed) return;
			if (timer) clearTimeout(timer);
			timer = setTimeout(async () => {
				if (disposed || !enabled) return;
				if (syncing) {
					pending = true;
					return;
				}
				syncing = true;
				try {
					await uploadCurrentWorkspace(scope);
				} catch (error) {
					console.warn("PMM automatic Cloud Sync failed:", error);
				} finally {
					syncing = false;
					if (pending && !disposed) {
						pending = false;
						scheduleSync();
					}
				}
			}, 1200);
		}

		async function handlePreferencesChanged() {
			await refreshPreferences();
			if (enabled) scheduleSync();
		}

		const handleWorkspaceChanged = () => scheduleSync();
		window.addEventListener("pmm:workspace-changed", handleWorkspaceChanged);
		window.addEventListener("pmm:cloud-sync-preferences-changed", handlePreferencesChanged);
		refreshPreferences();

		return () => {
			disposed = true;
			if (timer) clearTimeout(timer);
			window.removeEventListener("pmm:workspace-changed", handleWorkspaceChanged);
			window.removeEventListener("pmm:cloud-sync-preferences-changed", handlePreferencesChanged);
		};
	}, []);

	return null;
}

import { useEffect, useMemo, useState } from "react";
import { Cloud, RefreshCw, ShieldCheck, CloudOff } from "lucide-react";
import { cloudFetch } from "../../../connection/web/cloud/supabaseClient";
import { projectRepository } from "../../../storage/web/projectRepository";
import { memoryRepository } from "../../../storage/web/memoryRepository";

const CONSENT_VERSION = "pmm-cloud-sync-v1";

export default function CloudWorkspaceSyncPanel({ projects = [], memories = [] }) {
	const [mode, setMode] = useState("all");
	const [projectIds, setProjectIds] = useState([]);
	const [folderIds, setFolderIds] = useState([]);
	const [memoryIds, setMemoryIds] = useState([]);
	const [allFolders, setAllFolders] = useState([]);
	const [enabled, setEnabled] = useState(false);
	const [consentChecked, setConsentChecked] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
	const [snapshot, setSnapshot] = useState(null);

	const scope = useMemo(() => ({
		version: 1,
		mode,
		projects: mode === "projects" ? projectIds : [],
		folders: mode === "folders" ? folderIds : [],
		memories: mode === "memories" ? memoryIds : []
	}), [mode, projectIds, folderIds, memoryIds]);

	useEffect(() => {
		let active = true;
		cloudFetch("/v1/sync/preferences")
			.then(result => {
				if (!active) return;
				const preferences = result.preferences || {};
				setEnabled(Boolean(preferences.enabled));
				window.dispatchEvent(new Event("pmm:cloud-sync-preferences-changed"));
				if (preferences.scope?.version === 1) {
					setMode(preferences.scope.mode || "all");
					setProjectIds(preferences.scope.projects || []);
					setFolderIds(preferences.scope.folders || []);
					setMemoryIds(preferences.scope.memories || []);
				}
			})
			.catch(() => {});
		return () => { active = false; };
	}, []);

	useEffect(() => {
		let active = true;
		Promise.all(projects.map(project => memoryRepository.getAllFolders(project.id)))
			.then(groups => {
				if (active) setAllFolders(groups.flat());
			})
			.catch(() => {
				if (active) setAllFolders([]);
			});
		return () => { active = false; };
	}, [projects]);

	function toggleId(id, values, setter) {
		setter(values.includes(id) ? values.filter(value => value !== id) : [...values, id]);
	}

	function buildScopedWorkspace(allProjects, allFolders, allMemories) {
		if (scope.mode === "all") {
			return { projects: allProjects, folders: allFolders, memories: allMemories };
		}
		const selectedProjectIds = new Set(scope.projects);
		const selectedFolderIds = new Set(scope.folders);
		const selectedFolders = allFolders.filter(folder =>
			selectedProjectIds.has(folder.projectId) || selectedFolderIds.has(folder.id)
		);
		const selectedMemories = allMemories.filter(memory =>
			selectedProjectIds.has(memory.projectId) ||
			selectedFolderIds.has(memory.folderId) ||
			scope.memories.includes(memory.id)
		);
		const includedProjectIds = new Set([
			...selectedProjectIds,
			...selectedFolders.map(folder => folder.projectId),
			...selectedMemories.map(memory => memory.projectId)
		]);
		return {
			projects: allProjects.filter(project => includedProjectIds.has(project.id)),
			folders: selectedFolders,
			memories: selectedMemories
		};
	}

	async function uploadSnapshot() {
		const allProjects = await projectRepository.getAll();
		const groups = await Promise.all(allProjects.map(async project => {
			const [folders, projectMemories] = await Promise.all([
				memoryRepository.getAllFolders(project.id),
				memoryRepository.getAllMemories(project.id)
			]);
			return { folders, memories: projectMemories };
		}));
		const workspace = buildScopedWorkspace(
			allProjects,
			groups.flatMap(group => group.folders),
			groups.flatMap(group => group.memories)
		);
		const result = await cloudFetch("/v1/sync/snapshot", {
			method: "POST",
			body: JSON.stringify({ workspace })
		});
		setSnapshot(result);
		return result;
	}

	async function enableAndSync() {
		setError("");
		setMessage("");
		if (!consentChecked) {
			setError("Confirm that you understand the selected workspace data will be uploaded to PMM Cloud.");
			return;
		}
		const selectedCount = scope.mode === "projects" ? scope.projects.length
			: scope.mode === "folders" ? scope.folders.length
			: scope.mode === "memories" ? scope.memories.length : 1;
		if (selectedCount === 0) {
			setError(`Choose at least one item in Selected ${scope.mode}.`);
			return;
		}
		setBusy(true);
		try {
			await cloudFetch("/v1/sync/preferences", {
				method: "POST",
				body: JSON.stringify({ enabled: true, scope, consentVersion: CONSENT_VERSION })
			});
			setEnabled(true);
			window.dispatchEvent(new Event("pmm:cloud-sync-preferences-changed"));
			const result = await uploadSnapshot();
			setMessage("Cloud Sync enabled. Your selected data is now available to authorized connections.");
			setConsentChecked(false);
		} catch (syncError) {
			setError(syncError.message || "Could not enable Cloud Sync.");
		} finally {
			setBusy(false);
		}
	}

	async function syncNow() {
		setError("");
		setMessage("");
		setBusy(true);
		try {
			await cloudFetch("/v1/sync/preferences", {
				method: "POST",
				body: JSON.stringify({ enabled: true, scope, consentVersion: CONSENT_VERSION })
			});
			window.dispatchEvent(new Event("pmm:cloud-sync-preferences-changed"));
			const result = await uploadSnapshot();
			setMessage("Workspace snapshot updated.");
		} catch (syncError) {
			setError(syncError.message || "Could not synchronize the workspace.");
		} finally {
			setBusy(false);
		}
	}

	async function disableSync() {
		setError("");
		setMessage("");
		setBusy(true);
		try {
			await cloudFetch("/v1/sync/preferences", {
				method: "POST",
				body: JSON.stringify({ enabled: false, scope: null, consentVersion: null })
			});
			setEnabled(false);
			window.dispatchEvent(new Event("pmm:cloud-sync-preferences-changed"));
			setSnapshot(null);
			setMessage("Cloud Sync disabled. The Cloud snapshot has been deleted.");
		} catch (syncError) {
			setError(syncError.message || "Could not disable Cloud Sync.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className="connection-bridge-panel cloud-workspace-sync-panel">
			<div className="connection-section-heading">
				<h2><Cloud size={17} /> PMM Cloud Data Sync</h2>
				<p>Make selected workspace data available to remote MCP and REST clients. Nothing is uploaded until you explicitly enable sync.</p>
			</div>
			<div className="cloud-pairing-scope">
				<strong>Access scope</strong>
				<div className="connection-scope-options">
					<label><input type="radio" checked={mode === "all"} disabled={enabled} onChange={() => setMode("all")} /> Entire workspace</label>
					<label><input type="radio" checked={mode === "projects"} disabled={enabled} onChange={() => setMode("projects")} /> Selected Projects</label>
					<label><input type="radio" checked={mode === "folders"} disabled={enabled} onChange={() => setMode("folders")} /> Selected Folders</label>
					<label><input type="radio" checked={mode === "memories"} disabled={enabled} onChange={() => setMode("memories")} /> Selected Memories</label>
				</div>
				{mode === "projects" && (
					<div className="connection-choice-list">
						{projects.length ? projects.map(project => (
							<label key={project.id}>
								<input type="checkbox" checked={projectIds.includes(project.id)} disabled={enabled} onChange={() => toggleId(project.id, projectIds, setProjectIds)} />
								<span><strong>{project.name}</strong></span>
							</label>
						)) : <p className="muted">No Projects available.</p>}
					</div>
				)}
				{mode === "folders" && (
					<div className="connection-choice-list">
						{allFolders.length ? allFolders.map(folder => (
							<label key={folder.id}>
								<input type="checkbox" checked={folderIds.includes(folder.id)} disabled={enabled} onChange={() => toggleId(folder.id, folderIds, setFolderIds)} />
								<span><strong>{folder.name || "Untitled Folder"}</strong><small>{projects.find(project => project.id === folder.projectId)?.name || "Project"}</small></span>
							</label>
						)) : <p className="muted">No Folders available.</p>}
					</div>
				)}
				{mode === "memories" && (
					<div className="connection-choice-list">
						{memories.length ? memories.map(memory => (
							<label key={memory.id}>
								<input type="checkbox" checked={memoryIds.includes(memory.id)} disabled={enabled} onChange={() => toggleId(memory.id, memoryIds, setMemoryIds)} />
								<span><strong>{memory.title || "Untitled Memory"}</strong></span>
							</label>
						)) : <p className="muted">No Memories available.</p>}
					</div>
				)}
			</div>
			{enabled ? (
				<>
					<div className="connection-editor-actions">
						<button type="button" className="secondary-button" onClick={syncNow} disabled={busy}><RefreshCw size={15} /> {busy ? "Syncing..." : "Sync now"}</button>
						<button type="button" className="secondary-button" onClick={disableSync} disabled={busy}><CloudOff size={15} /> Disable and delete Cloud copy</button>
					</div>
					<p className="connection-note cloud-sync-enabled-status"><ShieldCheck size={15} /> Cloud Sync is enabled.</p>
				</>
			) : (
				<>
					<label className="connection-note">
						<input type="checkbox" checked={consentChecked} onChange={event => setConsentChecked(event.target.checked)} />
						I agree to upload the data included in the selected access scope to PMM Cloud so authorized connections can read it.
					</label>
					<button type="button" className="primary-button" onClick={enableAndSync} disabled={busy}><Cloud size={15} /> {busy ? "Enabling and syncing..." : "Enable Cloud Sync"}</button>
				</>
			)}
			{snapshot && <p className="connection-note">Snapshot v{snapshot.version} · {snapshot.counts?.projects || 0} Projects · {snapshot.counts?.folders || 0} Folders · {snapshot.counts?.memories || 0} Memories</p>}
			{error && <p className="connection-form-error" role="alert">{error}</p>}
			{message && <p className="connection-note" role="status">{message}</p>}
			<p className="connection-note"><ShieldCheck size={15} /> Access scope applies to this Cloud Sync snapshot. Selected Projects include their Folders and Memories; Selected Folders include their Memories. Disabling sync deletes the Cloud snapshot. Each AI credential has its own narrower scope. Cloud Sync currently mirrors one authoritative PMM browser workspace; multi-device merge is not implemented yet.</p>
		</section>
	);
}

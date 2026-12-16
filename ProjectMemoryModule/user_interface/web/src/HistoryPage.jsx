import { useEffect, useMemo, useState } from "react";
import {
	Activity,
	ArrowLeft,
	Folder,
	Brain,
	FolderOpen,
	RefreshCw,
	Eye,
	History,
	RotateCcw,
	Trash2,
} from "lucide-react";
import {
	getCurrentGlobalVersion,
	getGlobalHistory,
	reconstructWorkspaceAtVersion,
	restoreChangeSet,
	deleteAllHistory,
} from "./storage/versionRepository";
import "./HistoryPage.css";

const FILTERS = [
	{ id: "all", label: "All activity" },
	{ id: "project", label: "Projects" },
	{ id: "folder", label: "Folders" },
	{ id: "memory", label: "Memories" },
	{ id: "deleted", label: "Deleted" },
];

function getEntityLabel(entityType) {
	switch (entityType) {
		case "project": return "Project";
		case "folder": return "Folder";
		case "memory": return "Memory";
		default: return entityType || "Item";
	}
}

function getEventIcon(entityType) {
	switch (entityType) {
		case "project": return Folder;
		case "folder": return FolderOpen;
		case "memory": return Brain;
		default: return Activity;
	}
}

function getChangeSummary(changeSet) {
	if (changeSet.description) return changeSet.description;
	const firstEvent = changeSet.events?.[0];
	if (!firstEvent) return "Workspace updated";
	const entity = getEntityLabel(firstEvent.entityType).toLowerCase();
	const action = firstEvent.action || "updated";
	return `${action.charAt(0).toUpperCase() + action.slice(1)} ${entity}${changeSet.events.length > 1 ? ` and ${changeSet.events.length - 1} other change(s)` : ""}`;
}

function formatDate(value) {
	if (!value) return "Unknown date";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "Unknown date";
	return new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(date);
}

function isDeletedChange(changeSet) {
	return changeSet.reason === "project_deletion" ||
		(changeSet.events || []).some((event) => event.action === "deleted");
}

function matchesFilter(changeSet, filter) {
	if (filter === "all") return true;
	if (filter === "deleted") return isDeletedChange(changeSet);
	return (changeSet.events || []).some((event) => event.entityType === filter);
}

function getEntityName(event) {
	const value = event.after || event.before;
	if (!value || typeof value !== "object") return getEntityLabel(event.entityType);
	return value.title || value.name || value.label || getEntityLabel(event.entityType);
}

function formatValue(value) {
	if (value === null || value === undefined) return "None";
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

function getLineDiff(beforeText, afterText) {
	const before = String(beforeText ?? "").split("\n");
	const after = String(afterText ?? "").split("\n");
	const rows = Array.from({ length: before.length + 1 }, () =>
		Array(after.length + 1).fill(0)
	);

	for (let i = before.length - 1; i >= 0; i -= 1) {
		for (let j = after.length - 1; j >= 0; j -= 1) {
			rows[i][j] = before[i] === after[j]
				? rows[i + 1][j + 1] + 1
				: Math.max(rows[i + 1][j], rows[i][j + 1]);
		}
	}

	const result = [];
	let i = 0;
	let j = 0;
	while (i < before.length && j < after.length) {
		if (before[i] === after[j]) {
			result.push({ type: "unchanged", text: before[i] });
			i += 1;
			j += 1;
		} else if (rows[i + 1][j] >= rows[i][j + 1]) {
			result.push({ type: "deleted", text: before[i] });
			i += 1;
		} else {
			result.push({ type: "added", text: after[j] });
			j += 1;
		}
	}
	while (i < before.length) {
		result.push({ type: "deleted", text: before[i] });
		i += 1;
	}
	while (j < after.length) {
		result.push({ type: "added", text: after[j] });
		j += 1;
	}
	return result;
}

const DISPLAY_FIELDS = {
	project: ["name", "description"],
	folder: ["name"],
	memory: ["title", "description", "content"],
};

const HIDDEN_METADATA_FIELDS = new Set([
	"id",
	"projectId",
	"folderId",
	"createdAt",
	"updatedAt",
	"deletedAt",
	"lastUpdatedAt",
	"timestamp",
]);

function getChangedFields(event) {
	const before = event.before && typeof event.before === "object" ? event.before : {};
	const after = event.after && typeof event.after === "object" ? event.after : {};
	const allowed = DISPLAY_FIELDS[event.entityType] || [];
	const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
	return keys
		.filter((key) => !HIDDEN_METADATA_FIELDS.has(key) && (allowed.includes(key) || !DISPLAY_FIELDS[event.entityType]))
		.filter((key) => formatValue(before[key]) !== formatValue(after[key]))
		.map((key) => ({ key, before: before[key], after: after[key] }));
}

function ChangeDiff({ event }) {
	const fields = getChangedFields(event);
	if (!event.before || !event.after) {
		const value = event.after ?? event.before ?? {};
		const allowed = DISPLAY_FIELDS[event.entityType] || [];
		const visibleEntries = Object.entries(value).filter(([key, fieldValue]) =>
			!HIDDEN_METADATA_FIELDS.has(key) &&
			(allowed.includes(key) || !DISPLAY_FIELDS[event.entityType]) &&
			fieldValue !== null && fieldValue !== undefined && fieldValue !== ""
		);
		return (
			<div className="history-diff-fields">
				{visibleEntries.map(([key, fieldValue]) => (
					<div className="history-diff-block" key={key}>
						<div className="history-diff-field-label">{key}</div>
						<pre className={`history-diff-line ${event.after ? "added" : "deleted"}`}>
							{formatValue(fieldValue)}
						</pre>
					</div>
				))}
			</div>
		);
	}

	if (fields.length === 0) {
		return <p className="history-no-field-changes">No visible content changes were recorded.</p>;
	}

	return (
		<div className="history-diff-fields">
			{fields.map(({ key, before, after }) => {
				const isText = typeof before === "string" && typeof after === "string";
				return (
					<div className="history-diff-block" key={key}>
						<div className="history-diff-field-label">{key}</div>
						{isText ? (
							<div className="history-diff-lines">
								{getLineDiff(before, after).map((line, index) => (
									<div className={`history-diff-line ${line.type}`} key={`${key}-${index}`}>
										<span className="history-diff-marker">
											{line.type === "added" ? "+" : line.type === "deleted" ? "−" : " "}
										</span>
										<pre>{line.text || " "}</pre>
									</div>
								))}
							</div>
						) : (
							<div className="history-diff-value-pair">
								<pre className="history-diff-line deleted">{formatValue(before)}</pre>
								<pre className="history-diff-line added">{formatValue(after)}</pre>
							</div>
						)}
					</div>
				);
			})}
		</div>
	);
}

function getEntityLocation(entity, locationState) {
	if (!entity) return "Unknown location";
	const projects = locationState.projects || [];
	const folders = locationState.folders || [];
	const project = projects.find((item) => item.id === entity.projectId);
	const folder = folders.find((item) => item.id === entity.folderId);
	const parts = [];
	if (project?.name) parts.push(project.name);
	if (folder?.name) parts.push(folder.name);
	if (!folder && (entity.entityType === "memory" || entity.folderId === null || entity.folderId === undefined)) parts.push("Unfiled");
	return parts.join(" / ") || "Workspace";
}

function toPlainText(value) {
	if (typeof value !== "string") return "";
	const text = value
		.replace(/<\s*br\s*\/?\s*>/gi, "\n")
		.replace(/<\s*\/(p|div|section|article|h[1-6]|li|blockquote)\s*>/gi, "\n")
		.replace(/<\s*(p|div|section|article|h[1-6]|li|blockquote)(\s[^>]*)?>/gi, "")
		.replace(/<[^>]*>/g, "");
	const decoder = document.createElement("textarea");
	decoder.innerHTML = text;
	return decoder.value.replace(/\n{3,}/g, "\n\n").trim();
}

function VersionPreview({ state, events = [] }) {
	if (!state) return null;

	const allProjects = state.projects || [];
	const allFolders = state.folders || [];
	const allMemories = state.memories || [];
	const activeEvents = events.filter((event) => event.action !== "deleted");
	const deletedEvents = events.filter((event) => event.action === "deleted" && event.before);

	const projectEvents = activeEvents.filter((event) => event.entityType === "project");
	const folderEvents = activeEvents.filter((event) => event.entityType === "folder");
	const memoryEvents = activeEvents.filter((event) => event.entityType === "memory");

	const affectedProjectIds = new Set(
		projectEvents.map((event) => event.entityId)
	);
	const affectedFolderIds = new Set(
		folderEvents.map((event) => event.entityId)
	);
	const affectedMemoryIds = new Set(
		memoryEvents.map((event) => event.entityId)
	);

	const addParentLocation = (entity) => {
		if (!entity) return;
		if (entity.projectId) affectedProjectIds.add(entity.projectId);
		if (entity.folderId) affectedFolderIds.add(entity.folderId);
	};

	[...folderEvents, ...memoryEvents].forEach((event) => {
		addParentLocation(event.after);
		addParentLocation(event.before);
		if (event.projectId) affectedProjectIds.add(event.projectId);
	});

	deletedEvents.forEach((event) => {
		if (event.entityType === "project") return;
		addParentLocation(event.before);
		if (event.projectId) affectedProjectIds.add(event.projectId);
	});

	const deletedProjectIds = new Set(
		deletedEvents.filter((event) => event.entityType === "project").map((event) => event.entityId)
	);
	const projects = allProjects.filter(
		(project) => affectedProjectIds.has(project.id) && !deletedProjectIds.has(project.id)
	);
	const folders = allFolders.filter((folder) => affectedFolderIds.has(folder.id));
	const memories = allMemories.filter((memory) => affectedMemoryIds.has(memory.id));

	const createdIds = new Set(
		activeEvents.filter((event) => event.action === "created")
			.map((event) => `${event.entityType}:${event.entityId}`)
	);
	const locationState = { ...state, projects: allProjects, folders: allFolders };
	const hasVisibleItems = projects.length > 0 || folders.length > 0 ||
		memories.length > 0 || deletedEvents.length > 0;

	return (
		<div className="history-version-preview">
			<div className="history-preview-summary">
				<div><strong>{projects.length + deletedEvents.filter((event) => event.entityType === "project").length}</strong><span>Projects affected</span></div>
				<div><strong>{folders.length + deletedEvents.filter((event) => event.entityType === "folder").length}</strong><span>Folders affected</span></div>
				<div><strong>{memories.length + deletedEvents.filter((event) => event.entityType === "memory").length}</strong><span>Memories affected</span></div>
			</div>

			{!hasVisibleItems ? (
				<div className="history-preview-empty">No affected items were recorded in this change set.</div>
			) : (
				projects.map((project) => {
					const projectFolders = folders.filter((folder) => folder.projectId === project.id);
					const projectMemories = memories.filter((memory) => memory.projectId === project.id);
					return (
						<section className={`history-preview-project${createdIds.has(`project:${project.id}`) ? " is-created" : ""}`} key={project.id}>
							<div className="history-preview-project-heading">
								<Folder size={16} />
								<strong>{project.name || "Untitled project"}</strong>
								{createdIds.has(`project:${project.id}`) && <span className="history-preview-status created">Created</span>}
							</div>
							{projectEvents.some((event) => event.entityId === project.id && event.action !== "created") && project.description && (
								<p>{project.description}</p>
							)}
							{projectFolders.map((folder) => {
								const folderMemories = projectMemories.filter((memory) => memory.folderId === folder.id);
								const folderCreated = createdIds.has(`folder:${folder.id}`);
								return (
									<div className={`history-preview-folder${folderCreated ? " is-created" : ""}`} key={folder.id}>
										<div>
											<FolderOpen size={14} />
											<strong>{folder.name || "Untitled folder"}</strong>
											{folderCreated && <span className="history-preview-status created">Created</span>}
										</div>
										{folderMemories.map((memory) => (
											<MemoryVersionCard key={memory.id} memory={memory} state={locationState} created={createdIds.has(`memory:${memory.id}`)} />
										))}
									</div>
								);
							})}
							{projectMemories.filter((memory) => !memory.folderId || !projectFolders.some((folder) => folder.id === memory.folderId)).map((memory) => (
								<MemoryVersionCard key={memory.id} memory={memory} state={locationState} created={createdIds.has(`memory:${memory.id}`)} />
							))}
						</section>
					);
				})
			)}

			{deletedEvents.length > 0 && (
				<section className="history-deleted-preview">
					<div className="history-deleted-preview-heading">Deleted in this version</div>
					{deletedEvents.map((event) => {
						const entity = { ...event.before, entityType: event.entityType };
						const name = entity.title || entity.name || getEntityLabel(event.entityType);
						return (
							<article className="history-deleted-entity" key={event.id || `${event.entityType}:${event.entityId}`}>
								<div className="history-deleted-entity-title">{name}</div>
								{entity.description && <p>{entity.description}</p>}
								{event.entityType === "memory" && entity.content && <div className="history-preview-memory-content">{toPlainText(entity.content)}</div>}
								<div className="history-deleted-location">Was in: {getEntityLocation(entity, locationState)}</div>
							</article>
						);
					})}
				</section>
			)}
		</div>
	);
}

function MemoryVersionCard({ memory, state, created }) {
	const memoryWithType = { ...memory, entityType: "memory" };
	return (
		<article className={`history-preview-memory-card${created ? " is-created" : ""}`}>
			<div className="history-preview-memory-title">
				<Brain size={14} />
				<strong>{memory.title || "Untitled memory"}</strong>
				{created && <span className="history-preview-status created">Created</span>}
			</div>
			{memory.description && <p className="history-preview-memory-description">{memory.description}</p>}
			{memory.content && <div className="history-preview-memory-content">{toPlainText(memory.content)}</div>}
			<div className="history-preview-memory-location">Location: {getEntityLocation(memoryWithType, state)}</div>
		</article>
	);
}

export default function HistoryPage() {
	const [history, setHistory] = useState([]);
	const [currentVersion, setCurrentVersion] = useState(0);
	const [filter, setFilter] = useState("all");
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [selectedChangeSet, setSelectedChangeSet] = useState(null);
	const [detailMode, setDetailMode] = useState("changes");
	const [versionState, setVersionState] = useState(null);
	const [versionLoading, setVersionLoading] = useState(false);
	const [versionError, setVersionError] = useState("");
	const [recoveryLoading, setRecoveryLoading] = useState(false);
	const [recoveryError, setRecoveryError] = useState("");
	const [recoveryConflicts, setRecoveryConflicts] = useState([]);
	const [recoveryMessage, setRecoveryMessage] = useState("");
	const [showDeleteHistory, setShowDeleteHistory] = useState(false);
	const [deletePhrase, setDeletePhrase] = useState("");
	const [deleteHistoryLoading, setDeleteHistoryLoading] = useState(false);
	const [deleteHistoryError, setDeleteHistoryError] = useState("");

	useEffect(() => {
		let active = true;
		async function loadHistory() {
			setLoading(true);
			setError("");
			try {
				const [loadedHistory, version] = await Promise.all([
					getGlobalHistory(),
					getCurrentGlobalVersion(),
				]);
				if (!active) return;
				setHistory(loadedHistory);
				setCurrentVersion(version);
			} catch (loadError) {
				console.error("Failed to load global history:", loadError);
				if (active) setError("Could not load workspace history.");
			} finally {
				if (active) setLoading(false);
			}
		}
		loadHistory();
		return () => { active = false; };
	}, []);

	useEffect(() => {
		let active = true;
		async function loadVersion() {
			if (!selectedChangeSet || detailMode !== "version") return;
			setVersionLoading(true);
			setVersionError("");
			setVersionState(null);
			try {
				const version = selectedChangeSet.globalVersion ?? selectedChangeSet.versionNumber;
				const reconstructed = await reconstructWorkspaceAtVersion(version);
				if (active) setVersionState(reconstructed.state);
			} catch (loadError) {
				console.error("Failed to reconstruct workspace version:", loadError);
				if (active) setVersionError(loadError.message || "Could not reconstruct this version.");
			} finally {
				if (active) setVersionLoading(false);
			}
		}
		loadVersion();
		return () => { active = false; };
	}, [selectedChangeSet, detailMode]);

	const filteredHistory = useMemo(
		() => history.filter((changeSet) => matchesFilter(changeSet, filter)),
		[history, filter]
	);

	async function handleDeleteAllHistory() {
		if (deletePhrase !== "I want to delete history" || deleteHistoryLoading) return;
		setDeleteHistoryLoading(true);
		setDeleteHistoryError("");
		try {
			await deleteAllHistory();
			setHistory([]);
			setCurrentVersion(1);
			setSelectedChangeSet(null);
			setVersionState(null);
			setFilter("all");
			setShowDeleteHistory(false);
			setDeletePhrase("");
			setRecoveryMessage("");
			setRecoveryError("");
			setRecoveryConflicts([]);
		} catch (deleteError) {
			console.error("Failed to delete all history:", deleteError);
			setDeleteHistoryError(deleteError.message || "Could not delete history.");
		} finally {
			setDeleteHistoryLoading(false);
		}
	}

	function openChangeSet(changeSet) {
		setSelectedChangeSet(changeSet);
		setDetailMode("changes");
		setVersionState(null);
		setVersionError("");
	}

	function returnToTimeline() {
		setSelectedChangeSet(null);
		setVersionState(null);
		setVersionError("");
		setRecoveryError("");
		setRecoveryConflicts([]);
		setRecoveryMessage("");
	}

	async function handleRestoreChangeSet() {
		if (!selectedChangeSet || recoveryLoading) return;

		const version = selectedChangeSet.globalVersion ?? selectedChangeSet.versionNumber;
		const confirmed = window.confirm(
			`Restore the workspace items affected by Change Set #${version} to the state immediately after that version? Unrelated items will remain unchanged, and a new Change Set will be created.`
		);
		if (!confirmed) return;

		setRecoveryLoading(true);
		setRecoveryError("");
		setRecoveryConflicts([]);
		setRecoveryMessage("");

		try {
			const result = await restoreChangeSet(selectedChangeSet.id);
			setRecoveryMessage(
				`Successfully restored the affected items to Change Set #${version}. The restore was saved as new Change Set #${result.changeSet.globalVersion}.`
			);

			try {
				const [loadedHistory, latestVersion] = await Promise.all([
					getGlobalHistory(),
					getCurrentGlobalVersion(),
				]);
				setHistory(loadedHistory);
				setCurrentVersion(latestVersion);
			} catch (refreshError) {
				console.error("Recovery succeeded, but History refresh failed:", refreshError);
			}
		} catch (recoverError) {
			console.error("Failed to restore Change Set:", recoverError);
			setRecoveryError(recoverError.message || "Could not restore this Change Set.");
			setRecoveryConflicts(Array.isArray(recoverError.conflicts) ? recoverError.conflicts : []);
		} finally {
			setRecoveryLoading(false);
		}
	}

	return (
		<div className="history-page">
			{selectedChangeSet ? (
				<>
					<button className="history-back-button" type="button" onClick={returnToTimeline}>
						<ArrowLeft size={15} /> Back to history
					</button>
					<div className="page-heading history-heading">
						<div>
							<p className="eyebrow">CHANGE SET · VERSION #{selectedChangeSet.globalVersion ?? selectedChangeSet.versionNumber}</p>
							<h1>{getChangeSummary(selectedChangeSet)}</h1>
							<p className="muted">{formatDate(selectedChangeSet.createdAt)} · {selectedChangeSet.events?.length || 0} changes</p>
						</div>
					</div>

					<div className="history-detail-toggle" role="tablist" aria-label="Change set view">
						<button type="button" role="tab" aria-selected={detailMode === "changes"} className={detailMode === "changes" ? "selected" : ""} onClick={() => setDetailMode("changes")}>
							<Activity size={15} /> Changes
						</button>
						<button type="button" role="tab" aria-selected={detailMode === "version"} className={detailMode === "version" ? "selected" : ""} onClick={() => setDetailMode("version")}>
							<Eye size={15} /> Show version
						</button>
					</div>

					{detailMode === "changes" ? (
						<div className="history-change-list">
							{(selectedChangeSet.events || []).map((event, index) => {
								const Icon = getEventIcon(event.entityType);
								return (
									<article className="history-change-card" key={event.id || index}>
										<div className="history-change-card-heading">
											<div className="history-change-entity-icon"><Icon size={15} /></div>
											<div>
												<strong>{getEntityName(event)}</strong>
												<span>{getEntityLabel(event.entityType)} · {event.action || "updated"}</span>
											</div>
										</div>
										<ChangeDiff event={event} />
									</article>
								);
							})}
							{(!selectedChangeSet.events || selectedChangeSet.events.length === 0) && (
								<div className="history-empty">No individual changes were recorded for this version.</div>
							)}
						</div>
					) : (
						<div className="history-version-panel">
							<div className="history-version-panel-heading">
								<div><strong>Affected items in change set #{selectedChangeSet.globalVersion ?? selectedChangeSet.versionNumber}</strong><span>Read-only preview. Your current workspace will not be changed.</span></div>
							</div>
							{versionLoading ? (
								<div className="history-empty"><RefreshCw className="history-loading-icon" size={22} /><p>Reconstructing version...</p></div>
							) : versionError ? (
								<div className="history-empty"><p>{versionError}</p></div>
							) : (
								<VersionPreview state={versionState} events={selectedChangeSet.events || []} />
							)}
						</div>
					)}

					<div className="history-recover-area">
						<div><strong>Recover this Change Set</strong><span>Affected items are restored to the state immediately after this version. Unrelated items are preserved, and the restore is recorded as a new Change Set.</span></div>
						<button type="button" className="history-recover-button" onClick={handleRestoreChangeSet} disabled={recoveryLoading}>
							<RotateCcw size={15} /> {recoveryLoading ? "Restoring..." : "Restore this version"}
						</button>
					</div>
					{recoveryMessage && (
						<div className="history-recovery-feedback success" role="status">{recoveryMessage}</div>
					)}
					{recoveryError && (
						<div className="history-recovery-feedback error" role="alert">
							<strong>{recoveryError}</strong>
							{recoveryConflicts.length > 0 && (
								<ul>
									{recoveryConflicts.map((conflict, index) => (
										<li key={conflict.entityId || index}>
											<strong>{getEntityLabel(conflict.entityType)}: {conflict.name}</strong>
											<span>{conflict.reason}</span>
										</li>
									))}
								</ul>
							)}
						</div>
					)}
				</>
			) : (
				<>
					<div className="page-heading history-heading">
						<div>
							<p className="eyebrow">WORKSPACE</p>
							<h1>History</h1>
							<p className="muted">A chronological record of changes across your entire workspace.</p>
						</div>
						<div className="history-version"><span>Current version</span><strong>#{currentVersion}</strong></div>
					</div>

					<div className="history-toolbar">
						<div className="history-filters" role="group" aria-label="Filter history">
							{FILTERS.map((item) => (
								<button key={item.id} type="button" className={filter === item.id ? "selected" : ""} onClick={() => setFilter(item.id)}>
									{item.label}
								</button>
							))}
						</div>
						<span className="history-count">{filteredHistory.length} {filteredHistory.length === 1 ? "change set" : "change sets"}</span>
					</div>

					{loading ? (
						<div className="history-empty"><RefreshCw className="history-loading-icon" size={22} /><p>Loading history...</p></div>
					) : error ? (
						<div className="history-empty"><p>{error}</p></div>
					) : filteredHistory.length === 0 ? (
						<div className="history-empty">
							<Activity size={28} />
							<h2>No activity found</h2>
							<p>{history.length === 0 ? "Changes made in this workspace will appear here." : "There are no changes matching this filter."}</p>
						</div>
					) : (
						<div className="history-timeline">
							{filteredHistory.map((changeSet) => {
								const firstEvent = changeSet.events?.[0];
								const Icon = getEventIcon(firstEvent?.entityType);
								return (
									<button className="history-entry history-entry-button" type="button" key={changeSet.id} onClick={() => openChangeSet(changeSet)}>
										<div className="history-entry-icon"><Icon size={17} /></div>
										<div className="history-entry-content">
											<div className="history-entry-topline">
												<strong>{getChangeSummary(changeSet)}</strong>
												<span className="history-entry-version">#{changeSet.globalVersion ?? changeSet.versionNumber}</span>
											</div>
											<div className="history-entry-meta">
												<span>{formatDate(changeSet.createdAt)}</span>
												<span>{changeSet.eventCount ?? changeSet.events?.length ?? 0} changes</span>
												{changeSet.reason && changeSet.reason !== "user_action" && <span className="history-reason">{changeSet.reason.replaceAll("_", " ")}</span>}
											</div>
										</div>
									</button>
								);
							})}
						</div>
					)}
					<section className="history-danger-zone">
						<div className="history-danger-zone-copy">
							<strong><Trash2 size={15} /> Danger Zone</strong>
							<p>Permanently delete all Change Sets, Change Events and historical snapshots. Your current Projects, Folders and Memories will remain untouched.</p>
						</div>
						<button type="button" className="history-delete-all-button" onClick={() => { setDeletePhrase(""); setDeleteHistoryError(""); setShowDeleteHistory(true); }}>
							<Trash2 size={15} /> Delete All History
						</button>
					</section>
					{showDeleteHistory && (
						<div className="history-modal-backdrop" role="presentation">
							<section className="history-delete-modal" role="dialog" aria-modal="true" aria-labelledby="history-delete-title">
								<div className="history-delete-modal-heading"><Trash2 size={18} /><strong id="history-delete-title">Delete all history?</strong></div>
								<p>This permanently deletes all historical Change Sets, Change Events and snapshots. Current Projects, Folders and Memories will not be changed. A fresh Version #1 baseline will be created.</p>
								<label htmlFor="history-delete-confirmation">Type this exact sentence to confirm:</label>
								<code>I want to delete history</code>
								<input id="history-delete-confirmation" type="text" value={deletePhrase} onChange={(event) => setDeletePhrase(event.target.value)} placeholder="Type confirmation phrase..." autoComplete="off" />
								{deleteHistoryError && <div className="history-delete-error" role="alert">{deleteHistoryError}</div>}
								<div className="history-delete-modal-actions">
									<button type="button" onClick={() => { if (!deleteHistoryLoading) setShowDeleteHistory(false); }} disabled={deleteHistoryLoading}>Cancel</button>
									<button type="button" onClick={handleDeleteAllHistory} disabled={deletePhrase !== "I want to delete history" || deleteHistoryLoading}>{deleteHistoryLoading ? "Deleting..." : "Delete All History"}</button>
								</div>
							</section>
						</div>
					)}

				</>
			)}
		</div>
	);
}

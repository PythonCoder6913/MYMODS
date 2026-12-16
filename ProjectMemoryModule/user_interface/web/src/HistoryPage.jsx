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
} from "lucide-react";
import {
	getCurrentGlobalVersion,
	getGlobalHistory,
	reconstructWorkspaceAtVersion,
} from "./storage/versionRepository";
import "./HistoryPage.css";

const FILTERS = [
	{ id: "all", label: "All activity" },
	{ id: "project", label: "Projects" },
	{ id: "folder", label: "Folders" },
	{ id: "memory", label: "Memories" },
	{ id: "deleted", label: "Deleted" },
];

const ENTITY_COLLECTIONS = {
	project: "projects",
	folder: "folders",
	memory: "memories",
};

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

function getChangedFields(event) {
	const before = event.before && typeof event.before === "object" ? event.before : {};
	const after = event.after && typeof event.after === "object" ? event.after : {};
	const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
	return keys
		.filter((key) => formatValue(before[key]) !== formatValue(after[key]))
		.map((key) => ({ key, before: before[key], after: after[key] }));
}

function ChangeDiff({ event }) {
	const fields = getChangedFields(event);
	if (!event.before || !event.after) {
		const value = event.after ?? event.before;
		return (
			<div className="history-diff-block">
				<div className="history-diff-field-label">
					{event.action === "deleted" ? "Removed item" : "Added item"}
				</div>
				<pre className={event.after ? "history-diff-line added" : "history-diff-line deleted"}>
					{formatValue(value)}
				</pre>
			</div>
		);
	}

	if (fields.length === 0) {
		return <p className="history-no-field-changes">No field-level differences were recorded.</p>;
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

function VersionPreview({ state }) {
	if (!state) return null;
	const projects = state.projects || [];
	const folders = state.folders || [];
	const memories = state.memories || [];

	return (
		<div className="history-version-preview">
			<div className="history-preview-summary">
				<div><strong>{projects.length}</strong><span>Projects</span></div>
				<div><strong>{folders.length}</strong><span>Folders</span></div>
				<div><strong>{memories.length}</strong><span>Memories</span></div>
			</div>
			{projects.length === 0 ? (
				<div className="history-preview-empty">This version contains no projects.</div>
			) : projects.map((project) => {
				const projectFolders = folders.filter((folder) => folder.projectId === project.id);
				const projectMemories = memories.filter((memory) => memory.projectId === project.id);
				return (
					<section className="history-preview-project" key={project.id}>
						<div className="history-preview-project-heading">
							<Folder size={16} />
							<strong>{project.name || "Untitled project"}</strong>
						</div>
						{project.description && <p>{project.description}</p>}
						{projectFolders.map((folder) => {
							const folderMemories = projectMemories.filter((memory) => memory.folderId === folder.id);
							return (
								<div className="history-preview-folder" key={folder.id}>
									<div><FolderOpen size={14} /><strong>{folder.name || "Untitled folder"}</strong></div>
									{folderMemories.length > 0 ? folderMemories.map((memory) => (
										<div className="history-preview-memory" key={memory.id}>
											<Brain size={13} />
											<span>{memory.title || "Untitled memory"}</span>
										</div>
									)) : <span className="history-preview-muted">No memories</span>}
								</div>
							);
						})}
						{projectMemories.filter((memory) => !memory.folderId || !projectFolders.some((folder) => folder.id === memory.folderId)).map((memory) => (
							<div className="history-preview-memory unfiled" key={memory.id}>
								<Brain size={13} />
								<span>{memory.title || "Untitled memory"}</span>
								<small>Unfiled</small>
							</div>
						))}
					</section>
				);
			})}
		</div>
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
								<div><strong>Workspace at version #{selectedChangeSet.globalVersion ?? selectedChangeSet.versionNumber}</strong><span>Read-only preview. Your current workspace will not be changed.</span></div>
								<badge-placeholder />
							</div>
							{versionLoading ? (
								<div className="history-empty"><RefreshCw className="history-loading-icon" size={22} /><p>Reconstructing version...</p></div>
							) : versionError ? (
								<div className="history-empty"><p>{versionError}</p></div>
							) : (
								<VersionPreview state={versionState} />
							)}
						</div>
					)}

					<div className="history-recover-area">
						<div><strong>Recover this version</strong><span>Recovery will be recorded as a new Change Set. Existing history will remain untouched.</span></div>
						<button type="button" className="history-recover-button" disabled title="The safe recovery engine is not connected yet.">
							<RotateCcw size={15} /> Recover as new change
						</button>
					</div>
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
				</>
			)}
		</div>
	);
}

import { useEffect, useMemo, useState } from "react";
import { Activity, Folder, Brain, FolderOpen, RefreshCw } from "lucide-react";
import { getCurrentGlobalVersion, getGlobalHistory } from "./storage/versionRepository";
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
		case "project":
			return "Project";
		case "folder":
			return "Folder";
		case "memory":
			return "Memory";
		default:
			return entityType || "Item";
	}
}

function getEventIcon(entityType) {
	switch (entityType) {
		case "project":
			return Folder;
		case "folder":
			return FolderOpen;
		case "memory":
			return Brain;
		default:
			return Activity;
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

export default function HistoryPage() {
	const [history, setHistory] = useState([]);
	const [currentVersion, setCurrentVersion] = useState(0);
	const [filter, setFilter] = useState("all");
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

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

		return () => {
			active = false;
		};
	}, []);

	const filteredHistory = useMemo(
		() => history.filter((changeSet) => matchesFilter(changeSet, filter)),
		[history, filter]
	);

	return (
		<div className="history-page">
			<div className="page-heading history-heading">
				<div>
					<p className="eyebrow">WORKSPACE</p>
					<h1>History</h1>
					<p className="muted">
						A chronological record of changes across your entire workspace.
					</p>
				</div>
				<div className="history-version">
					<span>Current version</span>
					<strong>#{currentVersion}</strong>
				</div>
			</div>

			<div className="history-toolbar">
				<div className="history-filters" role="group" aria-label="Filter history">
					{FILTERS.map((item) => (
						<button
							key={item.id}
							type="button"
							className={filter === item.id ? "selected" : ""}
							onClick={() => setFilter(item.id)}
						>
							{item.label}
						</button>
					))}
				</div>
				<span className="history-count">
					{filteredHistory.length} {filteredHistory.length === 1 ? "change set" : "change sets"}
				</span>
			</div>

			{loading ? (
				<div className="history-empty">
					<RefreshCw className="history-loading-icon" size={22} />
					<p>Loading history...</p>
				</div>
			) : error ? (
				<div className="history-empty">
					<p>{error}</p>
				</div>
			) : filteredHistory.length === 0 ? (
				<div className="history-empty">
					<Activity size={28} />
					<h2>No activity found</h2>
					<p>
						{history.length === 0
							? "Changes made in this workspace will appear here."
							: "There are no changes matching this filter."}
					</p>
				</div>
			) : (
				<div className="history-timeline">
					{filteredHistory.map((changeSet) => {
						const firstEvent = changeSet.events?.[0];
						const Icon = getEventIcon(firstEvent?.entityType);

						return (
							<article className="history-entry" key={changeSet.id}>
								<div className="history-entry-icon">
									<Icon size={17} />
								</div>
								<div className="history-entry-content">
									<div className="history-entry-topline">
										<strong>{getChangeSummary(changeSet)}</strong>
										<span className="history-entry-version">
											#{changeSet.globalVersion ?? changeSet.versionNumber}
										</span>
									</div>
									<div className="history-entry-meta">
										<span>{formatDate(changeSet.createdAt)}</span>
										<span>{changeSet.eventCount ?? changeSet.events?.length ?? 0} changes</span>
										{changeSet.reason && changeSet.reason !== "user_action" && (
											<span className="history-reason">
												{changeSet.reason.replaceAll("_", " ")}
											</span>
										)}
									</div>
								</div>
							</article>
						);
					})}
				</div>
			)}
		</div>
	);
}

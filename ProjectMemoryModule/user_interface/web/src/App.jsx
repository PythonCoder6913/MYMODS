
import MemoryPage from "./MemoryPage";
import HistoryPage from "./HistoryPage";
import { useEffect, useState } from "react";
import {
	ArrowRight,
	History as HistoryIcon,
	Brain,
	Plus,
	ChevronDown,
	ChevronRight,
	Database,
	Folder,
	FolderCog,
	LayoutDashboard,
	Settings,
	Workflow,
	UserRound,
	Info,
	HardDrive,
	Cloud,
	Pencil,
	Trash2,
	X,
} from "lucide-react";
import "./App.css";
import { projectRepository } from "./storage/projectRepository";
import { getLocalStorageOverview } from "./storage/storageProvider";
import { getStorageProvider } from "./storage/storageProviderManager";
import { validateWorkspaceBundle, restoreWorkspaceBundle } from "./storage/workspaceRestore";

const googleDriveProvider = getStorageProvider("google-drive");
import {
	initializeGlobalHistory,
	getGlobalHistory,
	getRecentActivityRange,
	setRecentActivityRange,
	getCheckpointInterval,
	setCheckpointInterval,
	deleteAllHistory,
} from "./storage/versionRepository";

function App() {
	const [page, setPage] = useState("Dashboard");
	const [settingsScope, setSettingsScope] = useState("Global");
	const [settingsSection, setSettingsSection] = useState("General");
	const [theme, setTheme] = useState(() => {
		const savedTheme = window.localStorage.getItem("pmm-theme");
		return ["light", "dark", "system"].includes(savedTheme)
			? savedTheme
			: "system";
	});

	useEffect(() => {
		const applyTheme = () => {
			const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
			const activeTheme = theme === "system"
				? (prefersDark ? "dark" : "light")
				: theme;
			document.documentElement.dataset.theme = activeTheme;
		};

		applyTheme();
		window.localStorage.setItem("pmm-theme", theme);

		if (theme !== "system") return undefined;

		const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
		mediaQuery.addEventListener("change", applyTheme);
		return () => mediaQuery.removeEventListener("change", applyTheme);
	}, [theme]);
	const [selectedProject, setSelectedProject] = useState("");
	const [projects, setProjects] = useState([]);
	const [totalMemories, setTotalMemories] = useState(0);
	const [projectsExpanded, setProjectsExpanded] = useState(true);
	const [editingProject, setEditingProject] = useState(null);
	const [creatingProject, setCreatingProject] = useState(false);
	const [projectForm, setProjectForm] = useState({
		name: "",
		description: "",
	});
	const [projectSaving, setProjectSaving] = useState(false);

	useEffect(() => {
		async function initializeApp() {
			try {
				await initializeGlobalHistory();

				const [loadedProjects, memoryCount] = await Promise.all([
					projectRepository.getAll(),
					projectRepository.getTotalMemories(),
				]);

				setProjects(loadedProjects);
				setTotalMemories(memoryCount);
			} catch (error) {
				console.error("Failed to initialize PMM:", error);
				window.alert("Could not initialize PMM workspace.");
			}
		}

		initializeApp();
	}, []);

	const currentProject = projects.find(
		(project) => project.id === selectedProject
	);

	const pageTitle = page.startsWith("project:")
		? currentProject?.name || "Project Memory"
		: page;

	const isSettings = page === "Settings";

	function navigate(nextPage) {
		setPage(nextPage);
	}

	function openProject(project) {
		setSelectedProject(project.id);
		navigate(`project:${project.id}`);
	}

	async function refreshWorkspace() {
		const [loadedProjects, memoryCount] = await Promise.all([
			projectRepository.getAll(),
			projectRepository.getTotalMemories(),
		]);

		setProjects(loadedProjects);
		setTotalMemories(memoryCount);
	}


	async function createProject() {
		setEditingProject(null);
		setProjectForm({ name: "", description: "" });
		setCreatingProject(true);
	}

	async function saveNewProject() {
		if (!projectForm.name.trim()) return;

		setProjectSaving(true);

		try {
			const project = await projectRepository.create(projectForm);
			setProjects((current) => [...current, project]);
			setProjectsExpanded(true);
			setCreatingProject(false);
			setProjectForm({ name: "", description: "" });
			openProject(project);
		} catch (error) {
			console.error("Failed to create project:", error);
			window.alert(error.message || "Could not create project. Please try again.");
		} finally {
			setProjectSaving(false);
		}
	}

	function editProject(project) {
		setCreatingProject(false);
		setEditingProject(project);
		setProjectForm({
			name: project.name || "",
			description: project.description || "",
		});
	}

	function cancelEditProject() {
		setEditingProject(null);
		setCreatingProject(false);
		setProjectForm({
			name: "",
			description: "",
		});
	}

	async function saveProjectChanges() {
		if (!projectForm.name.trim() || !editingProject) return;

		setProjectSaving(true);

		try {
			const updatedProject = await projectRepository.update(
				editingProject.id,
				projectForm
			);

			setProjects((current) =>
				current.map((item) =>
					item.id === updatedProject.id ? updatedProject : item
				)
			);

			setEditingProject(null);
		} catch (error) {
			console.error("Failed to update project:", error);
			window.alert("Could not update project.");
		} finally {
			setProjectSaving(false);
		}
	}

	async function removeProject(project) {
		const confirmed = window.confirm(
			`Delete "${project.name}" and all its folders and memories? This project will be recoverable from History.`
		);

		if (!confirmed) return;

		try {
			const deleted = await projectRepository.delete(project.id);

			setTotalMemories((current) =>
				Math.max(0, current - deleted.memories.length)
			);

			setProjects((current) =>
				current.filter((item) => item.id !== project.id)
			);

			if (selectedProject === project.id) {
				setSelectedProject("");
				navigate("Dashboard");
			}
		} catch (error) {
			console.error("Failed to delete project:", error);
			window.alert("Could not delete project.");
		}
	}

	return (
		<div className={`app-shell ${isSettings ? "settings-mode" : ""}`}>
			<aside className="sidebar">
				<div className="brand">
					<div className="brand-icon">P</div>
					<span>PMM</span>
					<span className="version">v0.1</span>
				</div>

				<div className="nav-section">
					<p className="nav-label">WORKSPACE</p>

					<button
						className={`nav-item ${page === "Dashboard" ? "active" : ""}`}
						onClick={() => navigate("Dashboard")}
					>
						<LayoutDashboard aria-hidden="true" />
						Dashboard
					</button>


					<p className="nav-label project-label">PROJECTS</p>

					<button
						className="nav-item"
						onClick={() => setProjectsExpanded(!projectsExpanded)}
						aria-expanded={projectsExpanded}
					>
						<Folder aria-hidden="true" />
						<span className="nav-item-text">Projects</span>
						<span className="nav-chevron">
							{projectsExpanded ? <ChevronDown /> : <ChevronRight />}
						</span>
					</button>

					<button className="nav-item" onClick={createProject}>
						<Plus aria-hidden="true" />
						<span className="nav-item-text">New Project</span>
					</button>

					{projectsExpanded && (
						<div className="project-list">
							{projects.map((project) => (
								<div className="project-row" key={project.id}>
									<button
										className={`nav-item project-item ${
											page === `project:${project.id}` ? "active" : ""
										}`}
										onClick={() => openProject(project)}
										title={project.name}
									>
										<Folder
											className="project-indicator"
											aria-hidden="true"
										/>
										<span className="project-name">{project.name}</span>
									</button>

									<button
										className="project-action"
										onClick={() => editProject(project)}
										title="Edit project"
										aria-label={`Edit ${project.name}`}
									>
										<Pencil size={14} />
									</button>

									<button
										className="project-action delete"
										onClick={() => removeProject(project)}
										title="Delete project"
										aria-label={`Delete ${project.name}`}
									>
										<Trash2 size={14} />
									</button>
								</div>
							))}
						</div>
					)}
				</div>

				<div className="sidebar-bottom">
					<button
						className={`nav-item ${isSettings ? "active" : ""}`}
						onClick={() => navigate("Settings")}
					>
						<Settings aria-hidden="true" />
						Settings
					</button>

					<div className="user-profile">
						<div className="avatar">U</div>
						<div>
							<strong>My Workspace</strong>
							<small>Personal account</small>
						</div>
					</div>
				</div>
			</aside>

			<main className="main-area">
				<header className="topbar">
					<div className="breadcrumb">
						<span>PMM</span>
						<span className="breadcrumb-divider">/</span>
						<strong>{pageTitle}</strong>
					</div>

					<div className="topbar-right">
						<span className="status-dot" />
						<span>Local workspace</span>
					</div>
				</header>

				{isSettings ? (
					<SettingsPage
						scope={settingsScope}
						setScope={setSettingsScope}
						section={settingsSection}
						setSection={setSettingsSection}
						theme={theme}
						setTheme={setTheme}
						selectedProject={selectedProject}
						setSelectedProject={setSelectedProject}
						currentProject={currentProject}
						projects={projects}
					/>
				) : (
					<div className="page-content">
						{editingProject || creatingProject ? (
							<section className="memory-editor">
								<div className="memory-editor-heading">
									<h2>{creatingProject ? "Add Project" : "Edit Project"}</h2>

									<button
										className="memory-icon-button"
										onClick={cancelEditProject}
										disabled={projectSaving}
									>
										<X size={18} />
									</button>
								</div>

								<label htmlFor="project-name">Project Name</label>

								<input
									id="project-name"
									value={projectForm.name}
									onChange={(event) =>
										setProjectForm({
											...projectForm,
											name: event.target.value,
										})
									}
									placeholder="Give this project a name"
								/>

								<label htmlFor="project-description">Description</label>

								<textarea
									id="project-description"
									value={projectForm.description}
									onChange={(event) =>
										setProjectForm({
											...projectForm,
											description: event.target.value,
										})
									}
									placeholder="Write a short description..."
									rows={3}
								/>

								<div className="memory-editor-actions">
									<button
										className="secondary-button"
										onClick={cancelEditProject}
										disabled={projectSaving}
									>
										Cancel
									</button>

									<button
										className="primary-button"
										onClick={creatingProject ? saveNewProject : saveProjectChanges}
										disabled={!projectForm.name.trim() || projectSaving}
									>
										{projectSaving
											? (creatingProject ? "Creating..." : "Saving...")
											: (creatingProject ? "Create Project" : "Save Changes")}
									</button>
								</div>
							</section>
						) : (
							<>
								{page === "Dashboard" && (
									<Dashboard
										projects={projects}
										totalMemories={totalMemories}
										openProject={openProject}
										createProject={createProject}
										onShowHistory={() => navigate("History")}
									/>
								)}

								{page === "History" && <HistoryPage onWorkspaceRestored={refreshWorkspace} />}

								{page.startsWith("project:") && currentProject && (
									<MemoryPage
										title={currentProject.name}
										description={
											currentProject.description ||
											"Project memory space."
										}
										projectId={currentProject.id}
										onMemoryCountChange={setTotalMemories}
									/>
								)}

								{page === "Storage" && (
									<PlaceholderPage
										title="Storage"
										description="Manage memory storage providers and data locations."
									/>
								)}

								{page === "Versioning & Recovery" && (
									<PlaceholderPage
										title="Versioning & Recovery"
										description="View memory history and restore previous versions."
									/>
								)}

								{page === "Connections" && (
									<PlaceholderPage
										title="Connections"
										description="Manage AI connections, access permissions and integrations."
									/>
								)}
							</>
						)}
					</div>
				)}
			</main>
		</div>
	);
}

function Dashboard({
	projects,
	totalMemories,
	openProject,
	createProject,
	onShowHistory,
}) {
	return (
		<>
			<div className="page-heading">
				<div>
					<p className="eyebrow">OVERVIEW</p>
					<h1>Welcome to PMM</h1>
					<p className="muted">
						Your projects, organized in one place.
					</p>
				</div>

				<button className="primary-button" onClick={createProject}>
					<Plus size={17} />
					New Project
				</button>
			</div>

			<div className="stats-grid">
				<div className="stat-card">
					<div className="stat-icon">
						<Folder aria-hidden="true" />
					</div>
					<p>Projects</p>
					<h2>{projects.length}</h2>
					<span>Organized workspaces</span>
				</div>

				<div className="stat-card">
					<div className="stat-icon">
						<Brain aria-hidden="true" />
					</div>
					<p>Total Memories</p>
					<h2>{totalMemories}</h2>
					<span>Across all projects</span>
				</div>

			</div>

			<section className="recent-activity-section">
				<RecentActivityCard onShowHistory={onShowHistory} />
			</section>

			<section className="content-section">
				<div className="section-heading">
					<div>
						<h2>Your Projects</h2>
						<p className="muted">
							Open a project to manage its memories.
						</p>
					</div>
				</div>

				{projects.length === 0 && (
					<div className="empty-state project-empty-state">
						<div className="empty-icon">
							<Folder aria-hidden="true" />
						</div>
						<h2>No projects yet</h2>
						<p>Create your first project whenever you're ready.</p>
						<button className="primary-button" onClick={createProject}>
							<Plus size={17} />
							Create Project
						</button>
					</div>
				)}

				{projects.length > 0 && <div className="quick-grid">
					{projects.map((project) => (
						<button
							className="quick-card"
							key={project.id}
							onClick={() => openProject(project)}
						>
							<span className="quick-icon">
								<Folder aria-hidden="true" />
							</span>
							<strong>{project.name}</strong>
							<span>{project.description || "No description"}</span>
							<span className="quick-arrow">
								<ArrowRight aria-hidden="true" />
							</span>
						</button>
					))}

					<button className="quick-card" onClick={createProject}>
						<span className="quick-icon">
							<Plus aria-hidden="true" />
						</span>
						<strong>Create Project</strong>
						<span>Start a new workspace</span>
					</button>
				</div>}
			</section>
		</>
	);
}

function RecentActivityCard({ onShowHistory }) {
	const [history, setHistory] = useState([]);
	const [range, setRange] = useState("7d");
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	useEffect(() => {
		let active = true;

		async function loadRecentActivity() {
			try {
				const [items, configuredRange] = await Promise.all([
					getGlobalHistory(),
					getRecentActivityRange(),
				]);
				if (!active) return;
				setHistory(items);
				setRange(configuredRange);
			} catch (loadError) {
				console.error("Failed to load Recent Activity:", loadError);
				if (active) setError("Could not load recent activity.");
			} finally {
				if (active) setLoading(false);
			}
		}

		loadRecentActivity();
		return () => {
			active = false;
		};
	}, []);

	const visibleHistory = history.filter((item) => {
		if (range === "all") return true;
		const timestamp = new Date(item.createdAt).getTime();
		if (!Number.isFinite(timestamp)) return false;
		const durations = {
			"24h": 24 * 60 * 60 * 1000,
			"7d": 7 * 24 * 60 * 60 * 1000,
			"30d": 30 * 24 * 60 * 60 * 1000,
			"90d": 90 * 24 * 60 * 60 * 1000,
		};
		return timestamp >= Date.now() - durations[range];
	});

	const recentItems = visibleHistory.slice(0, 4);

	return (
		<button className="recent-activity-card" type="button" onClick={onShowHistory}>
			<div className="recent-activity-heading">
				<div className="recent-activity-heading-title">
					<span className="recent-activity-heading-icon"><HistoryIcon size={19} /></span>
					<div>
						<strong>History</strong>
						<span>Your latest workspace changes.</span>
					</div>
				</div>
				<span className="recent-activity-period">
					{range === "24h" ? "Last 24 hours" :
					 range === "7d" ? "Last 7 days" :
					 range === "30d" ? "Last 30 days" :
					 range === "90d" ? "Last 90 days" : "All time"}
				</span>
			</div>
			<div className="recent-activity-summary">
				<div className="recent-activity-summary-main">
					<span className="recent-activity-icon"><HistoryIcon size={20} /></span>
					<div className="recent-activity-summary-text">
						<span className="recent-activity-label">ACTIVITY IN SELECTED PERIOD</span>
						<strong className="recent-activity-count">
						{loading ? "..." : visibleHistory.length}
						</strong>
					</div>
				</div>
			</div>
			<div className="recent-activity-list">
				<strong className="recent-activity-list-heading">Recent changes</strong>
				{loading ? (
					<p>Loading recent changes...</p>
				) : error ? (
					<p>{error}</p>
				) : recentItems.length === 0 ? (
					<p>No activity in this period.</p>
				) : recentItems.map((item) => (
					<div className="recent-activity-item" key={item.id}>
						<span className="recent-activity-item-marker"><HistoryIcon size={15} /></span>
						<span className="recent-activity-item-description">{item.description || "Workspace updated"}</span>
						<small>{new Date(item.createdAt).toLocaleString()}</small>
					</div>
				))}
			</div>
			<span className="recent-activity-footer">Show full history <ArrowRight size={15} /></span>
		</button>
	);
}

function PlaceholderPage({ title, description }) {
	return (
		<>
			<div className="page-heading">
				<div>
					<p className="eyebrow">MANAGEMENT</p>
					<h1>{title}</h1>
					<p className="muted">{description}</p>
				</div>
			</div>

			<div className="empty-state">
				<div className="empty-icon">
					<Database aria-hidden="true" />
				</div>
				<h2>{title} is not configured yet</h2>
				<p>
					This section is part of the PMM interface.
					Its functionality will be added in a later step.
				</p>
			</div>
		</>
	);
}


function formatStorageBytes(bytes) {
	if (!Number.isFinite(bytes)) return "Not available";
	if (bytes < 1024) return `${bytes} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let value = bytes / 1024;
	let unitIndex = 0;

	while (value >= 1024 && unitIndex < units.length - 1) {
		value /= 1024;
		unitIndex += 1;
	}

	return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIndex]}`;
}

function SettingsPage({
	scope,
	setScope,
	section,
	setSection,
	theme,
	setTheme,
	selectedProject,
	setSelectedProject,
	currentProject,
	projects,
}) {
	const [recentActivityRange, setRecentActivityRangeState] = useState("7d");
	const [checkpointInterval, setCheckpointIntervalState] = useState(10);
	const [settingsSaving, setSettingsSaving] = useState(false);
	const [settingsError, setSettingsError] = useState("");
	const [showDeleteHistory, setShowDeleteHistory] = useState(false);
	const [deletePhrase, setDeletePhrase] = useState("");
	const [deleteHistoryLoading, setDeleteHistoryLoading] = useState(false);
	const [deleteHistoryError, setDeleteHistoryError] = useState("");
	const [storageOverview, setStorageOverview] = useState(null);
	const [storageLoading, setStorageLoading] = useState(false);
	const [storageRefreshKey, setStorageRefreshKey] = useState(0);
	const [storageError, setStorageError] = useState("");
	const [googleDriveConnection, setGoogleDriveConnection] = useState(
		() => googleDriveProvider.getConnection()
	);
	const [googleAuthReady, setGoogleAuthReady] = useState(false);
	const [googleDriveBusy, setGoogleDriveBusy] = useState(false);
	const [googleDriveError, setGoogleDriveError] = useState("");
	const [googleDriveSuccess, setGoogleDriveSuccess] = useState("");
	const [cloudWorkspaceBundle, setCloudWorkspaceBundle] = useState(null);
	const [cloudWorkspacePreview, setCloudWorkspacePreview] = useState(null);
	const [cloudRestoreDialog, setCloudRestoreDialog] = useState(false);
	const [cloudRestoreBusy, setCloudRestoreBusy] = useState(false);
	const [cloudRestorePhrase, setCloudRestorePhrase] = useState("");

	useEffect(() => {
		let active = true;

		Promise.all([
			getRecentActivityRange(),
			getCheckpointInterval(),
		])
			.then(([range, interval]) => {
				if (!active) return;
				setRecentActivityRangeState(range);
				setCheckpointIntervalState(interval);
			})
			.catch((error) => {
				console.error("Failed to load global settings:", error);
				if (active) setSettingsError("Could not load one or more settings.");
			});

		return () => {
			active = false;
		};
	}, []);


	useEffect(() => {
		if (section !== "Storage") return undefined;

		let active = true;
		setStorageLoading(true);
		setStorageError("");
		setGoogleDriveConnection(googleDriveProvider.getConnection());
		setGoogleDriveError("");
		setGoogleDriveSuccess("");

		googleDriveProvider.loadAuthorizationLibrary()
			.then(() => {
				if (active) setGoogleAuthReady(true);
			})
			.catch((error) => {
				console.error("Could not load Google authorization:", error);
				if (active) setGoogleDriveError(error.message);
			});

		getLocalStorageOverview()
			.then((overview) => {
				if (active) setStorageOverview(overview);
			})
			.catch((error) => {
				console.error("Failed to inspect local storage:", error);
				if (active) setStorageError("Could not read local storage information.");
			})
			.finally(() => {
				if (active) setStorageLoading(false);
			});

		return () => {
			active = false;
		};
	}, [section, storageRefreshKey]);

	async function handleGoogleDriveUpload() {
		if (googleDriveBusy || !googleDriveProvider.isConfigured()) return;

		setGoogleDriveBusy(true);
		setGoogleDriveError("");
		setGoogleDriveSuccess("");

		try {
			// Start the OAuth popup directly from the button's user gesture.
			const tokenRequest = googleDriveProvider.requestAccessToken();
			const accessToken = await tokenRequest;
			const result = await googleDriveProvider.uploadInitialWorkspace(accessToken);
			setGoogleDriveConnection(googleDriveProvider.getConnection());
			setGoogleDriveSuccess(
				`Workspace uploaded to ${result.fileName} (${formatStorageBytes(result.size)}).`
			);
		} catch (error) {
			console.error("Google Drive upload failed:", error);
			setGoogleDriveError(error.message || "Could not upload the Workspace to Google Drive.");
			setGoogleDriveConnection(googleDriveProvider.getConnection());
		} finally {
			setGoogleDriveBusy(false);
		}
	}

	async function handleGoogleDrivePreview() {
		if (googleDriveBusy || !googleDriveProvider.isConfigured()) return;
		setGoogleDriveBusy(true);
		setGoogleDriveError("");
		setGoogleDriveSuccess("");
		setCloudWorkspaceBundle(null);
		setCloudWorkspacePreview(null);
		try {
			const tokenRequest = googleDriveProvider.requestAccessToken();
			const accessToken = await tokenRequest;
			const connection = googleDriveProvider.getConnection();
			if (!connection?.fileId) throw new Error("No Google Drive Workspace backup is linked to this connection.");
			const bundle = await googleDriveProvider.download(accessToken, connection.fileId);
			const preview = validateWorkspaceBundle(bundle);
			setCloudWorkspaceBundle(bundle);
			setCloudWorkspacePreview(preview);
			setGoogleDriveSuccess("Cloud Workspace downloaded and validated. Local data has not been changed.");
		} catch (error) {
			console.error("Google Drive Workspace preview failed:", error);
			setGoogleDriveError(error.message || "Could not inspect the Cloud Workspace.");
		} finally {
			setGoogleDriveBusy(false);
		}
	}

	async function handleRestoreCloudWorkspace() {
		if (!cloudWorkspaceBundle || cloudRestoreBusy) return;
		setCloudRestoreBusy(true);
		setGoogleDriveError("");
		try {
			await restoreWorkspaceBundle(cloudWorkspaceBundle, { confirmReplace: true });
			setCloudRestoreDialog(false);
			setCloudRestorePhrase("");
			setCloudWorkspaceBundle(null);
			setCloudWorkspacePreview(null);
			window.location.reload();
		} catch (error) {
			console.error("Cloud Workspace restore failed:", error);
			setGoogleDriveError(error.message || "Could not restore the Cloud Workspace.");
		} finally {
			setCloudRestoreBusy(false);
		}
	}

	async function handleDeleteAllHistory() {
		if (deletePhrase !== "I want to delete history" || deleteHistoryLoading) return;
		setDeleteHistoryLoading(true);
		setDeleteHistoryError("");
		try {
			await deleteAllHistory();
			setShowDeleteHistory(false);
			setDeletePhrase("");
		} catch (error) {
			console.error("Failed to delete all history:", error);
			setDeleteHistoryError(error.message || "Could not delete history.");
		} finally {
			setDeleteHistoryLoading(false);
		}
	}

	async function updateSetting(save, value, updateState) {
		updateState(value);
		setSettingsSaving(true);
		setSettingsError("");

		try {
			await save(value);
		} catch (error) {
			console.error("Failed to save setting:", error);
			setSettingsError("Could not save this setting.");
		} finally {
			setSettingsSaving(false);
		}
	}

	const sections = [
		{ id: "Account", label: "Account", Icon: UserRound },
		{ id: "Info", label: "Info", Icon: Info },
		{ id: "General", label: "General", Icon: Settings },
		{ id: "Storage", label: "Storage", Icon: HardDrive },
	];

	return (
		<div className="settings-layout">
			<aside className="settings-sidebar">
				<p className="settings-label">SETTINGS</p>
				{sections.map(({ id, label, Icon }) => (
					<button
						key={id}
						className={`settings-nav-item ${section === id ? "selected" : ""}`}
						onClick={() => setSection(id)}
					>
						<Icon aria-hidden="true" />
						{label}
					</button>
				))}
			</aside>

			<section className="settings-content">
				<p className="settings-label">
					<Workflow aria-hidden="true" /> CONFIGURATION
				</p>
				<h1>{section}</h1>

				{section === "General" && (
					<>
						<p className="settings-description">
							Manage appearance and behavior preferences for PMM.
						</p>

						<div className="settings-group">
							<h2>Appearance</h2>
							<div className="setting-row">
								<div>
									<strong>Theme</strong>
									<p>Choose light, dark, or follow your device setting.</p>
								</div>
								<select
									className="settings-input"
									value={theme}
									onChange={(event) => setTheme(event.target.value)}
								>
									<option value="system">System default</option>
									<option value="light">Light</option>
									<option value="dark">Dark</option>
								</select>
							</div>
						</div>

						<div className="settings-group">
							<h2>History</h2>
							<div className="setting-row">
								<div>
									<strong>Recent Activity period</strong>
									<p>Choose how far back the Dashboard activity summary looks.</p>
								</div>
								<select
									className="settings-input"
									value={recentActivityRange}
									disabled={settingsSaving}
									onChange={(event) =>
										updateSetting(
											setRecentActivityRange,
											event.target.value,
											setRecentActivityRangeState
										)
									}
								>
									<option value="24h">Last 24 hours</option>
									<option value="7d">Last 7 days (default)</option>
									<option value="30d">Last 30 days</option>
									<option value="90d">Last 90 days</option>
									<option value="all">All time</option>
								</select>
							</div>
							<div className="setting-row">
								<div>
									<strong>Checkpoint interval</strong>
									<p>Create a full workspace checkpoint after this many global versions.</p>
								</div>
								<select
									className="settings-input"
									value={String(checkpointInterval)}
									disabled={settingsSaving}
									onChange={(event) =>
										updateSetting(
											setCheckpointInterval,
											Number(event.target.value),
											setCheckpointIntervalState
										)
									}
								>
									<option value="5">Every 5 versions</option>
									<option value="10">Every 10 versions (default)</option>
									<option value="20">Every 20 versions</option>
									<option value="50">Every 50 versions</option>
								</select>
							</div>
						</div>

						<div className="settings-group">
							<h2>Project Settings</h2>
							<div className="setting-row">
								<div>
									<strong>Project</strong>
									<p>Select a project to manage its name and details.</p>
								</div>
								<select
									className="settings-input"
									value={selectedProject}
									onChange={(event) => {
										setSelectedProject(event.target.value);
										setScope("Project");
									}}
								>
									{projects.map((project) => (
										<option key={project.id} value={project.id}>
											{project.name}
										</option>
									))}
								</select>
							</div>
							{scope === "Project" && currentProject && (
								<div className="setting-row">
									<div>
										<strong>Project name</strong>
										<p>The name used to identify this project.</p>
									</div>
									<span className="settings-value">{currentProject.name}</span>
								</div>
							)}
						</div>
					</>
				)}

				{section === "Account" && (
					<>
						<p className="settings-description">
							Your PMM account will use the shared MYMODS account system.
						</p>
						<div className="settings-empty-state">
							<UserRound size={24} />
							<strong>Account integration is planned</strong>
							<span>Account sign-in and profile management will be added with MYMODS.</span>
						</div>
					</>
				)}

				{section === "Info" && (
					<>
						<p className="settings-description">
							Information about Project Memory Module.
						</p>
						<div className="settings-group">
							<h2>Application</h2>
							<div className="setting-row">
								<div>
									<strong>Project Memory Module</strong>
									<p>Application version</p>
								</div>
								<span className="settings-value">v0.1</span>
							</div>
							<div className="setting-row">
								<div>
									<strong>Source code</strong>
									<p>PMM repository on GitHub.</p>
								</div>
								<a
									className="settings-link"
									href="https://github.com/PythonCoder6913/MYMODS"
									target="_blank"
									rel="noreferrer"
								>
									Open GitHub <ArrowRight size={14} />
								</a>
							</div>
						</div>
					</>
				)}

				{section === "Storage" && (
					<>
						<p className="settings-description">
							Choose a storage provider and manage the space used by PMM.
						</p>
						<div className="settings-group">
							<h2>Storage Provider</h2>
							<div className="setting-row">
								<div>
									<strong>Current provider</strong>
									<p>PMM currently stores its data in this browser using IndexedDB.</p>
								</div>
								<span className="storage-provider-status">
									<span className="storage-provider-status-dot" />
									Local · Active
								</span>
							</div>
						</div>

						<div className="settings-group storage-cloud-group">
							<div className="storage-overview-heading">
								<div>
									<h2>Connected Cloud Providers</h2>
									<p>Cloud providers receive a complete copy of your Local Workspace.</p>
								</div>
							</div>
							<div className="storage-cloud-provider-card">
								<div className="storage-cloud-provider-main">
									<span className="storage-cloud-provider-icon"><Cloud aria-hidden="true" /></span>
									<div className="storage-cloud-provider-copy">
										<strong>Google Drive</strong>
										<span>Workspace backup and future two-way synchronization.</span>
									</div>
								</div>
								<span className={`storage-cloud-provider-status ${googleDriveConnection?.status === "connected" ? "connected" : ""}`}>
									<span />
									{googleDriveConnection?.status === "connected" ? "Connected" :
										googleDriveConnection?.status === "initial-upload-pending" ? "Upload pending" : "Not connected"}
								</span>
							</div>
							{googleDriveConnection?.lastUploadedAt && (
								<p className="storage-cloud-provider-meta">
									Last uploaded: {new Date(googleDriveConnection.lastUploadedAt).toLocaleString()}
								</p>
							)}
							{!googleDriveProvider.isConfigured() && (
								<p className="storage-cloud-provider-help">
									Google OAuth is not configured yet. Add VITE_GOOGLE_CLIENT_ID to the web app environment before connecting.
								</p>
							)}
							{googleDriveError && <p className="settings-error">{googleDriveError}</p>}
							{googleDriveSuccess && <p className="storage-cloud-provider-success">{googleDriveSuccess}</p>}
							<button
								type="button"
								className="storage-cloud-provider-button"
								onClick={handleGoogleDriveUpload}
								disabled={!googleAuthReady || !googleDriveProvider.isConfigured() || googleDriveBusy}
							>
								{googleDriveBusy ? "Uploading Workspace..." :
									googleDriveConnection?.status === "connected" ? "Upload Workspace Now" : "Connect & Upload Workspace"}
							</button>
							<p className="storage-cloud-provider-help">
								
import MemoryPage from "./MemoryPage";
import HistoryPage from "./HistoryPage";
import { useEffect, useState } from "react";
import {
	ArrowRight,
	History as HistoryIcon,
	Brain,
	Plus,
	ChevronDown,
	ChevronRight,
	Database,
	Folder,
	FolderCog,
	LayoutDashboard,
	Settings,
	Workflow,
	UserRound,
	Info,
	HardDrive,
	Cloud,
	Pencil,
	Trash2,
	X,
} from "lucide-react";
import "./App.css";
import { projectRepository } from "./storage/projectRepository";
import { getLocalStorageOverview } from "./storage/storageProvider";
import { getStorageProvider } from "./storage/storageProviderManager";
import { validateWorkspaceBundle, restoreWorkspaceBundle } from "./storage/workspaceRestore";

const googleDriveProvider = getStorageProvider("google-drive");
import {
	initializeGlobalHistory,
	getGlobalHistory,
	getRecentActivityRange,
	setRecentActivityRange,
	getCheckpointInterval,
	setCheckpointInterval,
	deleteAllHistory,
} from "./storage/versionRepository";

function App() {
	const [page, setPage] = useState("Dashboard");
	const [settingsScope, setSettingsScope] = useState("Global");
	const [settingsSection, setSettingsSection] = useState("General");
	const [theme, setTheme] = useState(() => {
		const savedTheme = window.localStorage.getItem("pmm-theme");
		return ["light", "dark", "system"].includes(savedTheme)
			? savedTheme
			: "system";
	});

	useEffect(() => {
		const applyTheme = () => {
			const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
			const activeTheme = theme === "system"
				? (prefersDark ? "dark" : "light")
				: theme;
			document.documentElement.dataset.theme = activeTheme;
		};

		applyTheme();
		window.localStorage.setItem("pmm-theme", theme);

		if (theme !== "system") return undefined;

		const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
		mediaQuery.addEventListener("change", applyTheme);
		return () => mediaQuery.removeEventListener("change", applyTheme);
	}, [theme]);
	const [selectedProject, setSelectedProject] = useState("");
	const [projects, setProjects] = useState([]);
	const [totalMemories, setTotalMemories] = useState(0);
	const [projectsExpanded, setProjectsExpanded] = useState(true);
	const [editingProject, setEditingProject] = useState(null);
	const [creatingProject, setCreatingProject] = useState(false);
	const [projectForm, setProjectForm] = useState({
		name: "",
		description: "",
	});
	const [projectSaving, setProjectSaving] = useState(false);

	useEffect(() => {
		async function initializeApp() {
			try {
				await initializeGlobalHistory();

				const [loadedProjects, memoryCount] = await Promise.all([
					projectRepository.getAll(),
					projectRepository.getTotalMemories(),
				]);

				setProjects(loadedProjects);
				setTotalMemories(memoryCount);
			} catch (error) {
				console.error("Failed to initialize PMM:", error);
				window.alert("Could not initialize PMM workspace.");
			}
		}

		initializeApp();
	}, []);

	const currentProject = projects.find(
		(project) => project.id === selectedProject
	);

	const pageTitle = page.startsWith("project:")
		? currentProject?.name || "Project Memory"
		: page;

	const isSettings = page === "Settings";

	function navigate(nextPage) {
		setPage(nextPage);
	}

	function openProject(project) {
		setSelectedProject(project.id);
		navigate(`project:${project.id}`);
	}

	async function refreshWorkspace() {
		const [loadedProjects, memoryCount] = await Promise.all([
			projectRepository.getAll(),
			projectRepository.getTotalMemories(),
		]);

		setProjects(loadedProjects);
		setTotalMemories(memoryCount);
	}


	async function createProject() {
		setEditingProject(null);
		setProjectForm({ name: "", description: "" });
		setCreatingProject(true);
	}

	async function saveNewProject() {
		if (!projectForm.name.trim()) return;

		setProjectSaving(true);

		try {
			const project = await projectRepository.create(projectForm);
			setProjects((current) => [...current, project]);
			setProjectsExpanded(true);
			setCreatingProject(false);
			setProjectForm({ name: "", description: "" });
			openProject(project);
		} catch (error) {
			console.error("Failed to create project:", error);
			window.alert(error.message || "Could not create project. Please try again.");
		} finally {
			setProjectSaving(false);
		}
	}

	function editProject(project) {
		setCreatingProject(false);
		setEditingProject(project);
		setProjectForm({
			name: project.name || "",
			description: project.description || "",
		});
	}

	function cancelEditProject() {
		setEditingProject(null);
		setCreatingProject(false);
		setProjectForm({
			name: "",
			description: "",
		});
	}

	async function saveProjectChanges() {
		if (!projectForm.name.trim() || !editingProject) return;

		setProjectSaving(true);

		try {
			const updatedProject = await projectRepository.update(
				editingProject.id,
				projectForm
			);

			setProjects((current) =>
				current.map((item) =>
					item.id === updatedProject.id ? updatedProject : item
				)
			);

			setEditingProject(null);
		} catch (error) {
			console.error("Failed to update project:", error);
			window.alert("Could not update project.");
		} finally {
			setProjectSaving(false);
		}
	}

	async function removeProject(project) {
		const confirmed = window.confirm(
			`Delete "${project.name}" and all its folders and memories? This project will be recoverable from History.`
		);

		if (!confirmed) return;

		try {
			const deleted = await projectRepository.delete(project.id);

			setTotalMemories((current) =>
				Math.max(0, current - deleted.memories.length)
			);

			setProjects((current) =>
				current.filter((item) => item.id !== project.id)
			);

			if (selectedProject === project.id) {
				setSelectedProject("");
				navigate("Dashboard");
			}
		} catch (error) {
			console.error("Failed to delete project:", error);
			window.alert("Could not delete project.");
		}
	}

	return (
		<div className={`app-shell ${isSettings ? "settings-mode" : ""}`}>
			<aside className="sidebar">
				<div className="brand">
					<div className="brand-icon">P</div>
					<span>PMM</span>
					<span className="version">v0.1</span>
				</div>

				<div className="nav-section">
					<p className="nav-label">WORKSPACE</p>

					<button
						className={`nav-item ${page === "Dashboard" ? "active" : ""}`}
						onClick={() => navigate("Dashboard")}
					>
						<LayoutDashboard aria-hidden="true" />
						Dashboard
					</button>


					<p className="nav-label project-label">PROJECTS</p>

					<button
						className="nav-item"
						onClick={() => setProjectsExpanded(!projectsExpanded)}
						aria-expanded={projectsExpanded}
					>
						<Folder aria-hidden="true" />
						<span className="nav-item-text">Projects</span>
						<span className="nav-chevron">
							{projectsExpanded ? <ChevronDown /> : <ChevronRight />}
						</span>
					</button>

					<button className="nav-item" onClick={createProject}>
						<Plus aria-hidden="true" />
						<span className="nav-item-text">New Project</span>
					</button>

					{projectsExpanded && (
						<div className="project-list">
							{projects.map((project) => (
								<div className="project-row" key={project.id}>
									<button
										className={`nav-item project-item ${
											page === `project:${project.id}` ? "active" : ""
										}`}
										onClick={() => openProject(project)}
										title={project.name}
									>
										<Folder
											className="project-indicator"
											aria-hidden="true"
										/>
										<span className="project-name">{project.name}</span>
									</button>

									<button
										className="project-action"
										onClick={() => editProject(project)}
										title="Edit project"
										aria-label={`Edit ${project.name}`}
									>
										<Pencil size={14} />
									</button>

									<button
										className="project-action delete"
										onClick={() => removeProject(project)}
										title="Delete project"
										aria-label={`Delete ${project.name}`}
									>
										<Trash2 size={14} />
									</button>
								</div>
							))}
						</div>
					)}
				</div>

				<div className="sidebar-bottom">
					<button
						className={`nav-item ${isSettings ? "active" : ""}`}
						onClick={() => navigate("Settings")}
					>
						<Settings aria-hidden="true" />
						Settings
					</button>

					<div className="user-profile">
						<div className="avatar">U</div>
						<div>
							<strong>My Workspace</strong>
							<small>Personal account</small>
						</div>
					</div>
				</div>
			</aside>

			<main className="main-area">
				<header className="topbar">
					<div className="breadcrumb">
						<span>PMM</span>
						<span className="breadcrumb-divider">/</span>
						<strong>{pageTitle}</strong>
					</div>

					<div className="topbar-right">
						<span className="status-dot" />
						<span>Local workspace</span>
					</div>
				</header>

				{isSettings ? (
					<SettingsPage
						scope={settingsScope}
						setScope={setSettingsScope}
						section={settingsSection}
						setSection={setSettingsSection}
						theme={theme}
						setTheme={setTheme}
						selectedProject={selectedProject}
						setSelectedProject={setSelectedProject}
						currentProject={currentProject}
						projects={projects}
					/>
				) : (
					<div className="page-content">
						{editingProject || creatingProject ? (
							<section className="memory-editor">
								<div className="memory-editor-heading">
									<h2>{creatingProject ? "Add Project" : "Edit Project"}</h2>

									<button
										className="memory-icon-button"
										onClick={cancelEditProject}
										disabled={projectSaving}
									>
										<X size={18} />
									</button>
								</div>

								<label htmlFor="project-name">Project Name</label>

								<input
									id="project-name"
									value={projectForm.name}
									onChange={(event) =>
										setProjectForm({
											...projectForm,
											name: event.target.value,
										})
									}
									placeholder="Give this project a name"
								/>

								<label htmlFor="project-description">Description</label>

								<textarea
									id="project-description"
									value={projectForm.description}
									onChange={(event) =>
										setProjectForm({
											...projectForm,
											description: event.target.value,
										})
									}
									placeholder="Write a short description..."
									rows={3}
								/>

								<div className="memory-editor-actions">
									<button
										className="secondary-button"
										onClick={cancelEditProject}
										disabled={projectSaving}
									>
										Cancel
									</button>

									<button
										className="primary-button"
										onClick={creatingProject ? saveNewProject : saveProjectChanges}
										disabled={!projectForm.name.trim() || projectSaving}
									>
										{projectSaving
											? (creatingProject ? "Creating..." : "Saving...")
											: (creatingProject ? "Create Project" : "Save Changes")}
									</button>
								</div>
							</section>
						) : (
							<>
								{page === "Dashboard" && (
									<Dashboard
										projects={projects}
										totalMemories={totalMemories}
										openProject={openProject}
										createProject={createProject}
										onShowHistory={() => navigate("History")}
									/>
								)}

								{page === "History" && <HistoryPage onWorkspaceRestored={refreshWorkspace} />}

								{page.startsWith("project:") && currentProject && (
									<MemoryPage
										title={currentProject.name}
										description={
											currentProject.description ||
											"Project memory space."
										}
										projectId={currentProject.id}
										onMemoryCountChange={setTotalMemories}
									/>
								)}

								{page === "Storage" && (
									<PlaceholderPage
										title="Storage"
										description="Manage memory storage providers and data locations."
									/>
								)}

								{page === "Versioning & Recovery" && (
									<PlaceholderPage
										title="Versioning & Recovery"
										description="View memory history and restore previous versions."
									/>
								)}

								{page === "Connections" && (
									<PlaceholderPage
										title="Connections"
										description="Manage AI connections, access permissions and integrations."
									/>
								)}
							</>
						)}
					</div>
				)}
			</main>
		</div>
	);
}

function Dashboard({
	projects,
	totalMemories,
	openProject,
	createProject,
	onShowHistory,
}) {
	return (
		<>
			<div className="page-heading">
				<div>
					<p className="eyebrow">OVERVIEW</p>
					<h1>Welcome to PMM</h1>
					<p className="muted">
						Your projects, organized in one place.
					</p>
				</div>

				<button className="primary-button" onClick={createProject}>
					<Plus size={17} />
					New Project
				</button>
			</div>

			<div className="stats-grid">
				<div className="stat-card">
					<div className="stat-icon">
						<Folder aria-hidden="true" />
					</div>
					<p>Projects</p>
					<h2>{projects.length}</h2>
					<span>Organized workspaces</span>
				</div>

				<div className="stat-card">
					<div className="stat-icon">
						<Brain aria-hidden="true" />
					</div>
					<p>Total Memories</p>
					<h2>{totalMemories}</h2>
					<span>Across all projects</span>
				</div>

			</div>

			<section className="recent-activity-section">
				<RecentActivityCard onShowHistory={onShowHistory} />
			</section>

			<section className="content-section">
				<div className="section-heading">
					<div>
						<h2>Your Projects</h2>
						<p className="muted">
							Open a project to manage its memories.
						</p>
					</div>
				</div>

				{projects.length === 0 && (
					<div className="empty-state project-empty-state">
						<div className="empty-icon">
							<Folder aria-hidden="true" />
						</div>
						<h2>No projects yet</h2>
						<p>Create your first project whenever you're ready.</p>
						<button className="primary-button" onClick={createProject}>
							<Plus size={17} />
							Create Project
						</button>
					</div>
				)}

				{projects.length > 0 && <div className="quick-grid">
					{projects.map((project) => (
						<button
							className="quick-card"
							key={project.id}
							onClick={() => openProject(project)}
						>
							<span className="quick-icon">
								<Folder aria-hidden="true" />
							</span>
							<strong>{project.name}</strong>
							<span>{project.description || "No description"}</span>
							<span className="quick-arrow">
								<ArrowRight aria-hidden="true" />
							</span>
						</button>
					))}

					<button className="quick-card" onClick={createProject}>
						<span className="quick-icon">
							<Plus aria-hidden="true" />
						</span>
						<strong>Create Project</strong>
						<span>Start a new workspace</span>
					</button>
				</div>}
			</section>
		</>
	);
}

function RecentActivityCard({ onShowHistory }) {
	const [history, setHistory] = useState([]);
	const [range, setRange] = useState("7d");
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	useEffect(() => {
		let active = true;

		async function loadRecentActivity() {
			try {
				const [items, configuredRange] = await Promise.all([
					getGlobalHistory(),
					getRecentActivityRange(),
				]);
				if (!active) return;
				setHistory(items);
				setRange(configuredRange);
			} catch (loadError) {
				console.error("Failed to load Recent Activity:", loadError);
				if (active) setError("Could not load recent activity.");
			} finally {
				if (active) setLoading(false);
			}
		}

		loadRecentActivity();
		return () => {
			active = false;
		};
	}, []);

	const visibleHistory = history.filter((item) => {
		if (range === "all") return true;
		const timestamp = new Date(item.createdAt).getTime();
		if (!Number.isFinite(timestamp)) return false;
		const durations = {
			"24h": 24 * 60 * 60 * 1000,
			"7d": 7 * 24 * 60 * 60 * 1000,
			"30d": 30 * 24 * 60 * 60 * 1000,
			"90d": 90 * 24 * 60 * 60 * 1000,
		};
		return timestamp >= Date.now() - durations[range];
	});

	const recentItems = visibleHistory.slice(0, 4);

	return (
		<button className="recent-activity-card" type="button" onClick={onShowHistory}>
			<div className="recent-activity-heading">
				<div className="recent-activity-heading-title">
					<span className="recent-activity-heading-icon"><HistoryIcon size={19} /></span>
					<div>
						<strong>History</strong>
						<span>Your latest workspace changes.</span>
					</div>
				</div>
				<span className="recent-activity-period">
					{range === "24h" ? "Last 24 hours" :
					 range === "7d" ? "Last 7 days" :
					 range === "30d" ? "Last 30 days" :
					 range === "90d" ? "Last 90 days" : "All time"}
				</span>
			</div>
			<div className="recent-activity-summary">
				<div className="recent-activity-summary-main">
					<span className="recent-activity-icon"><HistoryIcon size={20} /></span>
					<div className="recent-activity-summary-text">
						<span className="recent-activity-label">ACTIVITY IN SELECTED PERIOD</span>
						<strong className="recent-activity-count">
						{loading ? "..." : visibleHistory.length}
						</strong>
					</div>
				</div>
			</div>
			<div className="recent-activity-list">
				<strong className="recent-activity-list-heading">Recent changes</strong>
				{loading ? (
					<p>Loading recent changes...</p>
				) : error ? (
					<p>{error}</p>
				) : recentItems.length === 0 ? (
					<p>No activity in this period.</p>
				) : recentItems.map((item) => (
					<div className="recent-activity-item" key={item.id}>
						<span className="recent-activity-item-marker"><HistoryIcon size={15} /></span>
						<span className="recent-activity-item-description">{item.description || "Workspace updated"}</span>
						<small>{new Date(item.createdAt).toLocaleString()}</small>
					</div>
				))}
			</div>
			<span className="recent-activity-footer">Show full history <ArrowRight size={15} /></span>
		</button>
	);
}

function PlaceholderPage({ title, description }) {
	return (
		<>
			<div className="page-heading">
				<div>
					<p className="eyebrow">MANAGEMENT</p>
					<h1>{title}</h1>
					<p className="muted">{description}</p>
				</div>
			</div>

			<div className="empty-state">
				<div className="empty-icon">
					<Database aria-hidden="true" />
				</div>
				<h2>{title} is not configured yet</h2>
				<p>
					This section is part of the PMM interface.
					Its functionality will be added in a later step.
				</p>
			</div>
		</>
	);
}


function formatStorageBytes(bytes) {
	if (!Number.isFinite(bytes)) return "Not available";
	if (bytes < 1024) return `${bytes} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let value = bytes / 1024;
	let unitIndex = 0;

	while (value >= 1024 && unitIndex < units.length - 1) {
		value /= 1024;
		unitIndex += 1;
	}

	return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIndex]}`;
}

function SettingsPage({
	scope,
	setScope,
	section,
	setSection,
	theme,
	setTheme,
	selectedProject,
	setSelectedProject,
	currentProject,
	projects,
}) {
	const [recentActivityRange, setRecentActivityRangeState] = useState("7d");
	const [checkpointInterval, setCheckpointIntervalState] = useState(10);
	const [settingsSaving, setSettingsSaving] = useState(false);
	const [settingsError, setSettingsError] = useState("");
	const [showDeleteHistory, setShowDeleteHistory] = useState(false);
	const [deletePhrase, setDeletePhrase] = useState("");
	const [deleteHistoryLoading, setDeleteHistoryLoading] = useState(false);
	const [deleteHistoryError, setDeleteHistoryError] = useState("");
	const [storageOverview, setStorageOverview] = useState(null);
	const [storageLoading, setStorageLoading] = useState(false);
	const [storageRefreshKey, setStorageRefreshKey] = useState(0);
	const [storageError, setStorageError] = useState("");
	const [googleDriveConnection, setGoogleDriveConnection] = useState(
		() => googleDriveProvider.getConnection()
	);
	const [googleAuthReady, setGoogleAuthReady] = useState(false);
	const [googleDriveBusy, setGoogleDriveBusy] = useState(false);
	const [googleDriveError, setGoogleDriveError] = useState("");
	const [googleDriveSuccess, setGoogleDriveSuccess] = useState("");
	const [cloudWorkspaceBundle, setCloudWorkspaceBundle] = useState(null);
	const [cloudWorkspacePreview, setCloudWorkspacePreview] = useState(null);
	const [cloudRestoreDialog, setCloudRestoreDialog] = useState(false);
	const [cloudRestoreBusy, setCloudRestoreBusy] = useState(false);

	useEffect(() => {
		let active = true;

		Promise.all([
			getRecentActivityRange(),
			getCheckpointInterval(),
		])
			.then(([range, interval]) => {
				if (!active) return;
				setRecentActivityRangeState(range);
				setCheckpointIntervalState(interval);
			})
			.catch((error) => {
				console.error("Failed to load global settings:", error);
				if (active) setSettingsError("Could not load one or more settings.");
			});

		return () => {
			active = false;
		};
	}, []);


	useEffect(() => {
		if (section !== "Storage") return undefined;

		let active = true;
		setStorageLoading(true);
		setStorageError("");
		setGoogleDriveConnection(googleDriveProvider.getConnection());
		setGoogleDriveError("");
		setGoogleDriveSuccess("");

		googleDriveProvider.loadAuthorizationLibrary()
			.then(() => {
				if (active) setGoogleAuthReady(true);
			})
			.catch((error) => {
				console.error("Could not load Google authorization:", error);
				if (active) setGoogleDriveError(error.message);
			});

		getLocalStorageOverview()
			.then((overview) => {
				if (active) setStorageOverview(overview);
			})
			.catch((error) => {
				console.error("Failed to inspect local storage:", error);
				if (active) setStorageError("Could not read local storage information.");
			})
			.finally(() => {
				if (active) setStorageLoading(false);
			});

		return () => {
			active = false;
		};
	}, [section, storageRefreshKey]);

	async function handleGoogleDriveUpload() {
		if (googleDriveBusy || !googleDriveProvider.isConfigured()) return;

		setGoogleDriveBusy(true);
		setGoogleDriveError("");
		setGoogleDriveSuccess("");

		try {
			// Start the OAuth popup directly from the button's user gesture.
			const tokenRequest = googleDriveProvider.requestAccessToken();
			const accessToken = await tokenRequest;
			const result = await googleDriveProvider.uploadInitialWorkspace(accessToken);
			setGoogleDriveConnection(googleDriveProvider.getConnection());
			setGoogleDriveSuccess(
				`Workspace uploaded to ${result.fileName} (${formatStorageBytes(result.size)}).`
			);
		} catch (error) {
			console.error("Google Drive upload failed:", error);
			setGoogleDriveError(error.message || "Could not upload the Workspace to Google Drive.");
			setGoogleDriveConnection(googleDriveProvider.getConnection());
		} finally {
			setGoogleDriveBusy(false);
		}
	}

	async function handleGoogleDrivePreview() {
		if (googleDriveBusy || !googleDriveProvider.isConfigured()) return;
		setGoogleDriveBusy(true);
		setGoogleDriveError("");
		setGoogleDriveSuccess("");
		setCloudWorkspaceBundle(null);
		setCloudWorkspacePreview(null);
		try {
			const tokenRequest = googleDriveProvider.requestAccessToken();
			const accessToken = await tokenRequest;
			const connection = googleDriveProvider.getConnection();
			if (!connection?.fileId) throw new Error("No Google Drive Workspace backup is linked to this connection.");
			const bundle = await googleDriveProvider.download(accessToken, connection.fileId);
			const preview = validateWorkspaceBundle(bundle);
			setCloudWorkspaceBundle(bundle);
			setCloudWorkspacePreview(preview);
			setGoogleDriveSuccess("Cloud Workspace downloaded and validated. Local data has not been changed.");
		} catch (error) {
			console.error("Google Drive Workspace preview failed:", error);
			setGoogleDriveError(error.message || "Could not inspect the Cloud Workspace.");
		} finally {
			setGoogleDriveBusy(false);
		}
	}

	async function handleRestoreCloudWorkspace() {
		if (!cloudWorkspaceBundle || cloudRestoreBusy) return;
		setCloudRestoreBusy(true);
		setGoogleDriveError("");
		try {
			await restoreWorkspaceBundle(cloudWorkspaceBundle, { confirmReplace: true });
			setCloudRestoreDialog(false);
			setCloudWorkspaceBundle(null);
			setCloudWorkspacePreview(null);
			window.location.reload();
		} catch (error) {
			console.error("Cloud Workspace restore failed:", error);
			setGoogleDriveError(error.message || "Could not restore the Cloud Workspace.");
		} finally {
			setCloudRestoreBusy(false);
		}
	}

	async function handleDeleteAllHistory() {
		if (deletePhrase !== "I want to delete history" || deleteHistoryLoading) return;
		setDeleteHistoryLoading(true);
		setDeleteHistoryError("");
		try {
			await deleteAllHistory();
			setShowDeleteHistory(false);
			setDeletePhrase("");
		} catch (error) {
			console.error("Failed to delete all history:", error);
			setDeleteHistoryError(error.message || "Could not delete history.");
		} finally {
			setDeleteHistoryLoading(false);
		}
	}

	async function updateSetting(save, value, updateState) {
		updateState(value);
		setSettingsSaving(true);
		setSettingsError("");

		try {
			await save(value);
		} catch (error) {
			console.error("Failed to save setting:", error);
			setSettingsError("Could not save this setting.");
		} finally {
			setSettingsSaving(false);
		}
	}

	const sections = [
		{ id: "Account", label: "Account", Icon: UserRound },
		{ id: "Info", label: "Info", Icon: Info },
		{ id: "General", label: "General", Icon: Settings },
		{ id: "Storage", label: "Storage", Icon: HardDrive },
	];

	return (
		<div className="settings-layout">
			<aside className="settings-sidebar">
				<p className="settings-label">SETTINGS</p>
				{sections.map(({ id, label, Icon }) => (
					<button
						key={id}
						className={`settings-nav-item ${section === id ? "selected" : ""}`}
						onClick={() => setSection(id)}
					>
						<Icon aria-hidden="true" />
						{label}
					</button>
				))}
			</aside>

			<section className="settings-content">
				<p className="settings-label">
					<Workflow aria-hidden="true" /> CONFIGURATION
				</p>
				<h1>{section}</h1>

				{section === "General" && (
					<>
						<p className="settings-description">
							Manage appearance and behavior preferences for PMM.
						</p>

						<div className="settings-group">
							<h2>Appearance</h2>
							<div className="setting-row">
								<div>
									<strong>Theme</strong>
									<p>Choose light, dark, or follow your device setting.</p>
								</div>
								<select
									className="settings-input"
									value={theme}
									onChange={(event) => setTheme(event.target.value)}
								>
									<option value="system">System default</option>
									<option value="light">Light</option>
									<option value="dark">Dark</option>
								</select>
							</div>
						</div>

						<div className="settings-group">
							<h2>History</h2>
							<div className="setting-row">
								<div>
									<strong>Recent Activity period</strong>
									<p>Choose how far back the Dashboard activity summary looks.</p>
								</div>
								<select
									className="settings-input"
									value={recentActivityRange}
									disabled={settingsSaving}
									onChange={(event) =>
										updateSetting(
											setRecentActivityRange,
											event.target.value,
											setRecentActivityRangeState
										)
									}
								>
									<option value="24h">Last 24 hours</option>
									<option value="7d">Last 7 days (default)</option>
									<option value="30d">Last 30 days</option>
									<option value="90d">Last 90 days</option>
									<option value="all">All time</option>
								</select>
							</div>
							<div className="setting-row">
								<div>
									<strong>Checkpoint interval</strong>
									<p>Create a full workspace checkpoint after this many global versions.</p>
								</div>
								<select
									className="settings-input"
									value={String(checkpointInterval)}
									disabled={settingsSaving}
									onChange={(event) =>
										updateSetting(
											setCheckpointInterval,
											Number(event.target.value),
											setCheckpointIntervalState
										)
									}
								>
									<option value="5">Every 5 versions</option>
									<option value="10">Every 10 versions (default)</option>
									<option value="20">Every 20 versions</option>
									<option value="50">Every 50 versions</option>
								</select>
							</div>
						</div>

						<div className="settings-group">
							<h2>Project Settings</h2>
							<div className="setting-row">
								<div>
									<strong>Project</strong>
									<p>Select a project to manage its name and details.</p>
								</div>
								<select
									className="settings-input"
									value={selectedProject}
									onChange={(event) => {
										setSelectedProject(event.target.value);
										setScope("Project");
									}}
								>
									{projects.map((project) => (
										<option key={project.id} value={project.id}>
											{project.name}
										</option>
									))}
								</select>
							</div>
							{scope === "Project" && currentProject && (
								<div className="setting-row">
									<div>
										<strong>Project name</strong>
										<p>The name used to identify this project.</p>
									</div>
									<span className="settings-value">{currentProject.name}</span>
								</div>
							)}
						</div>
					</>
				)}

				{section === "Account" && (
					<>
						<p className="settings-description">
							Your PMM account will use the shared MYMODS account system.
						</p>
						<div className="settings-empty-state">
							<UserRound size={24} />
							<strong>Account integration is planned</strong>
							<span>Account sign-in and profile management will be added with MYMODS.</span>
						</div>
					</>
				)}

				{section === "Info" && (
					<>
						<p className="settings-description">
							Information about Project Memory Module.
						</p>
						<div className="settings-group">
							<h2>Application</h2>
							<div className="setting-row">
								<div>
									<strong>Project Memory Module</strong>
									<p>Application version</p>
								</div>
								<span className="settings-value">v0.1</span>
							</div>
							<div className="setting-row">
								<div>
									<strong>Source code</strong>
									<p>PMM repository on GitHub.</p>
								</div>
								<a
									className="settings-link"
									href="https://github.com/PythonCoder6913/MYMODS"
									target="_blank"
									rel="noreferrer"
								>
									Open GitHub <ArrowRight size={14} />
								</a>
							</div>
						</div>
					</>
				)}

				{section === "Storage" && (
					<>
						<p className="settings-description">
							Choose a storage provider and manage the space used by PMM.
						</p>
						<div className="settings-group">
							<h2>Storage Provider</h2>
							<div className="setting-row">
								<div>
									<strong>Current provider</strong>
									<p>PMM currently stores its data in this browser using IndexedDB.</p>
								</div>
								<span className="storage-provider-status">
									<span className="storage-provider-status-dot" />
									Local · Active
								</span>
							</div>
						</div>

						<div className="settings-group storage-cloud-group">
							<div className="storage-overview-heading">
								<div>
									<h2>Connected Cloud Providers</h2>
									<p>Cloud providers receive a complete copy of your Local Workspace.</p>
								</div>
							</div>
							<div className="storage-cloud-provider-card">
								<div className="storage-cloud-provider-main">
									<span className="storage-cloud-provider-icon"><Cloud aria-hidden="true" /></span>
									<div className="storage-cloud-provider-copy">
										<strong>Google Drive</strong>
										<span>Workspace backup and future two-way synchronization.</span>
									</div>
								</div>
								<span className={`storage-cloud-provider-status ${googleDriveConnection?.status === "connected" ? "connected" : ""}`}>
									<span />
									{googleDriveConnection?.status === "connected" ? "Connected" :
										googleDriveConnection?.status === "initial-upload-pending" ? "Upload pending" : "Not connected"}
								</span>
							</div>
							{googleDriveConnection?.lastUploadedAt && (
								<p className="storage-cloud-provider-meta">
									Last uploaded: {new Date(googleDriveConnection.lastUploadedAt).toLocaleString()}
								</p>
							)}
							{!googleDriveProvider.isConfigured() && (
								<p className="storage-cloud-provider-help">
									Google OAuth is not configured yet. Add VITE_GOOGLE_CLIENT_ID to the web app environment before connecting.
								</p>
							)}
							{googleDriveError && <p className="settings-error">{googleDriveError}</p>}
							{googleDriveSuccess && <p className="storage-cloud-provider-success">{googleDriveSuccess}</p>}
							<button
								type="button"
								className="storage-cloud-provider-button"
								onClick={handleGoogleDriveUpload}
								disabled={!googleAuthReady || !googleDriveProvider.isConfigured() || googleDriveBusy}
							>
								{googleDriveBusy ? "Uploading Workspace..." :
									googleDriveConnection?.status === "connected" ? "Upload Workspace Now" : "Connect & Upload Workspace"}
							</button>
							<p className="storage-cloud-provider-help">
								The first connection uploads every PMM data store, including Global History and recovery records. Local data is never deleted by this upload.
							</p>
							{googleDriveConnection?.status === "connected" && (
								<button type="button" className="storage-cloud-provider-secondary-button" onClick={handleGoogleDrivePreview} disabled={!googleAuthReady || googleDriveBusy || cloudRestoreBusy}>
									{googleDriveBusy ? "Downloading & validating..." : "Preview Cloud Workspace"}
								</button>
							)}
							{cloudWorkspacePreview && (
								<div className="storage-cloud-preview">
									<div className="storage-cloud-preview-heading">
										<strong>Cloud Workspace Preview</strong>
										<span>Validated</span>
									</div>
									<p>Exported: {cloudWorkspacePreview.exportedAt ? new Date(cloudWorkspacePreview.exportedAt).toLocaleString() : "Unknown"}</p>
									<div className="storage-cloud-preview-grid">
										{[["Projects","projects"],["Folders","folders"],["Memories","memories"],["Legacy versions","memoryVersions"],["History snapshots","entitySnapshots"],["Change Sets","changeSets"],["Change Events","changeEvents"],["App metadata","appMeta"],["Deleted Projects","deletedProjects"]].map(([label,key]) => (
											<div key={key}><span>{label}</span><strong>{cloudWorkspacePreview.counts[key] ?? 0}</strong></div>
										))}
									</div>
									<p>This read-only preview does not change your Local Workspace.</p>
									<button type="button" className="storage-cloud-restore-button" onClick={() => { setCloudRestorePhrase(""); setCloudRestoreDialog(true); }} disabled={cloudRestoreBusy}>Replace Local Workspace with Cloud Version</button>
								</div>
							)}
							{cloudRestoreDialog && (
								<div className="storage-modal-backdrop" role="presentation">
									<section className="storage-cloud-restore-modal" role="dialog" aria-modal="true" aria-labelledby="cloud-restore-title">
										<div className="storage-delete-modal-heading"><Cloud size={18} /><strong id="cloud-restore-title">Replace Local Workspace?</strong></div>
										<p>This replaces all Local Projects, Folders, Memories, Global History, checkpoints and deleted-project recovery data with the validated Cloud copy.</p>
										<p className="storage-cloud-restore-warning">Your current Local Workspace will be replaced. This action cannot be undone from this screen.</p>
										<label className="storage-cloud-restore-confirm-label" htmlFor="cloud-restore-confirm">Type <strong>REPLACE LOCAL WORKSPACE</strong> to confirm</label>
										<input
											id="cloud-restore-confirm"
											className="storage-cloud-restore-confirm-input"
											type="text"
											value={cloudRestorePhrase}
											onChange={(event) => setCloudRestorePhrase(event.target.value)}
											autoComplete="off"
											spellCheck="false"
											disabled={cloudRestoreBusy}
										/>
										<div className="storage-delete-modal-actions">
											<button type="button" onClick={() => { setCloudRestoreDialog(false); setCloudRestorePhrase(""); }} disabled={cloudRestoreBusy}>Cancel</button>
											<button type="button" onClick={handleRestoreCloudWorkspace} disabled={cloudRestoreBusy || cloudRestorePhrase !== "REPLACE LOCAL WORKSPACE"}>{cloudRestoreBusy ? "Restoring..." : "Confirm Restore"}</button>
										</div>
									</section>
								</div>
							)}
						</div>

						<div className="settings-group storage-overview-group">
							<div className="storage-overview-heading">
								<div>
									<h2>Storage Overview</h2>
									<p>Usage figures are estimates supplied by your browser.</p>
								</div>
								<button
									type="button"
									className="storage-refresh-button"
									onClick={() => setStorageRefreshKey((current) => current + 1)}
									disabled={storageLoading}
									title="Refresh storage information"
								>
									{storageLoading ? "Checking..." : "Refresh"}
								</button>
							</div>

							{storageLoading && !storageOverview && (
								<p className="storage-information-message">Reading storage information...</p>
							)}
							{storageError && <p className="settings-error">{storageError}</p>}

							{storageOverview && (
								<div className="storage-metrics-grid">
									<div className="storage-metric-card">
										<span className="storage-metric-label">PMM data estimate</span>
										<strong>{formatStorageBytes(storageOverview.pmmBytes)}</strong>
										<small>Estimated size of records stored by PMM</small>
									</div>
									<div className="storage-metric-card">
										<span className="storage-metric-label">Browser origin usage</span>
										<strong>{formatStorageBytes(storageOverview.originUsage)}</strong>
										<small>All site data for this origin, not PMM alone</small>
									</div>
									<div className="storage-metric-card">
										<span className="storage-metric-label">Browser storage quota</span>
										<strong>{formatStorageBytes(storageOverview.originQuota)}</strong>
										<small>Maximum currently reported by the browser</small>
									</div>
								</div>
							)}

							<div className="storage-information-note">
								<HardDrive size={16} />
								<span>
									{storageOverview?.isPersisted === true
										? "The browser reports that this site's storage is persistent."
										: storageOverview?.isPersisted === false
											? "The browser has not granted persistent storage. It may clear site data under storage pressure."
											: "Persistent storage status is not available in this browser."}
								</span>
							</div>
							<p className="storage-measured-at">
								{storageOverview?.measuredAt
									? `Last checked: ${new Date(storageOverview.measuredAt).toLocaleString()}`
									: "Storage information has not been checked yet."}
							</p>
						</div>
						<section className="storage-danger-zone">
							<div className="storage-danger-zone-copy">
								<strong><Trash2 size={15} /> Danger Zone</strong>
								<p>Permanently delete all Change Sets, Change Events and historical snapshots. Your current Projects, Folders and Memories will remain untouched.</p>
							</div>
							<button type="button" className="storage-delete-all-button" onClick={() => { setDeletePhrase(""); setDeleteHistoryError(""); setShowDeleteHistory(true); }}>
								<Trash2 size={15} /> Delete All History
							</button>
						</section>
						{showDeleteHistory && (
							<div className="storage-modal-backdrop" role="presentation">
								<section className="storage-delete-modal" role="dialog" aria-modal="true" aria-labelledby="storage-delete-title">
									<div className="storage-delete-modal-heading"><Trash2 size={18} /><strong id="storage-delete-title">Delete all history?</strong></div>
									<p>This permanently deletes all historical Change Sets, Change Events and snapshots. Current Projects, Folders and Memories will not be changed. A fresh Version #1 baseline will be created.</p>
									<label htmlFor="storage-delete-confirmation">Type this exact sentence to confirm:</label>
									<code>I want to delete history</code>
									<input id="storage-delete-confirmation" type="text" value={deletePhrase} onChange={(event) => setDeletePhrase(event.target.value)} placeholder="Type confirmation phrase..." autoComplete="off" />
									{deleteHistoryError && <div className="storage-delete-error" role="alert">{deleteHistoryError}</div>}
									<div className="storage-delete-modal-actions">
										<button type="button" onClick={() => { if (!deleteHistoryLoading) setShowDeleteHistory(false); }} disabled={deleteHistoryLoading}>Cancel</button>
										<button type="button" onClick={handleDeleteAllHistory} disabled={deletePhrase !== "I want to delete history" || deleteHistoryLoading}>{deleteHistoryLoading ? "Deleting..." : "Delete All History"}</button>
									</div>
								</section>
							</div>
						)}

					</>
				)}

				{settingsError && <p className="settings-error">{settingsError}</p>}
				<div className="settings-footer">
					<span>Settings are saved automatically.</span>
				</div>
			</section>
		</div>
	);
}

export default App;

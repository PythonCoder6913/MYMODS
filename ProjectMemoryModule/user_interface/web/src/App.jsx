import MemoryPage from "./MemoryPage";
import { useEffect, useState } from "react";
import {
	Activity,
	ArrowRight,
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
	Pencil,
	Trash2,
	X,
} from "lucide-react";
import "./App.css";
import {
  openMemoryDatabase,
  requestToPromise,
  transactionToPromise,
  STORES,
} from "./storage/memoryDatabase";

async function getProjects() {
  const database = await openMemoryDatabase();
  const transaction = database.transaction(
    [STORES.PROJECTS],
    "readonly"
  );
  const completed = transactionToPromise(transaction);

  const projects = await requestToPromise(
    transaction.objectStore(STORES.PROJECTS).getAll()
  );

  await completed;
  return projects;
}

async function getTotalMemories() {
  const database = await openMemoryDatabase();
  const transaction = database.transaction(
    [STORES.MEMORIES],
    "readonly"
  );
  const completed = transactionToPromise(transaction);

  const total = await requestToPromise(
    transaction.objectStore(STORES.MEMORIES).count()
  );

  await completed;
  return total;
}

async function saveProject(project) {
  const database = await openMemoryDatabase();
  const transaction = database.transaction(
    [STORES.PROJECTS],
    "readwrite"
  );
  const completed = transactionToPromise(transaction);

  await requestToPromise(
    transaction.objectStore(STORES.PROJECTS).add(project)
  );

  await completed;
}

async function updateProject(project) {
  const database = await openMemoryDatabase();
  const transaction = database.transaction(
    [STORES.PROJECTS],
    "readwrite"
  );

  const completed = transactionToPromise(transaction);

  await requestToPromise(
    transaction.objectStore(STORES.PROJECTS).put(project)
  );

  await completed;
}

async function deleteProject(projectId) {
  const database = await openMemoryDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      [STORES.PROJECTS, STORES.FOLDERS, STORES.MEMORIES],
      "readwrite"
    );

    const projectStore = transaction.objectStore(STORES.PROJECTS);
    const folderStore = transaction.objectStore(STORES.FOLDERS);
    const memoryStore = transaction.objectStore(STORES.MEMORIES);

    const projectRequest = projectStore.get(projectId);

    projectRequest.onsuccess = () => {
      if (!projectRequest.result) {
        transaction.abort();
        return;
      }

      const folderRequest = folderStore
        .index("projectId")
        .getAll(projectId);

      const memoryRequest = memoryStore
        .index("projectId")
        .getAll(projectId);

      folderRequest.onsuccess = () => {
        for (const folder of folderRequest.result) {
          folderStore.delete(folder.id);
        }
      };

      memoryRequest.onsuccess = () => {
        for (const memory of memoryRequest.result) {
          memoryStore.delete(memory.id);
        }
      };

      projectStore.delete(projectId);
    };

    transaction.oncomplete = () => resolve();

    transaction.onerror = () => {
      reject(transaction.error || new Error("Project deletion failed."));
    };

    transaction.onabort = () => {
      reject(transaction.error || new Error("Project deletion aborted."));
    };
  });
}

function App() {
  const [page, setPage] = useState("Dashboard");
  const [settingsScope, setSettingsScope] = useState("Global");
  const [selectedProject, setSelectedProject] = useState("");
  const [projects, setProjects] = useState([]);
  const [totalMemories, setTotalMemories] = useState(0);
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const [editingProject, setEditingProject] = useState(null);
  const [projectForm, setProjectForm] = useState({
    name: "",
    description: "",
  });
  const [projectSaving, setProjectSaving] = useState(false);

  useEffect(() => {
    getProjects()
      .then(setProjects)
      .catch((error) => {
        console.error("Failed to load projects:", error);
      });

    getTotalMemories()
      .then(setTotalMemories)
      .catch((error) => {
        console.error("Failed to load total memories:", error);
      });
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

  async function createProject() {
    const name = window.prompt("Enter project name:");

    if (!name?.trim()) return;

    const description =
      window.prompt("Enter project description (optional):") ?? "";

    const project = {
      id: crypto.randomUUID(),
      name: name.trim(),
      description: description.trim(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      await saveProject(project);
      setProjects((current) => [...current, project]);
      setProjectsExpanded(true);
      openProject(project);
    } catch (error) {
      console.error("Failed to create project:", error);
      window.alert("Could not create project. Please try again.");
    }
  }

function editProject(project) {
	setEditingProject(project);
	setProjectForm({
		name: project.name || "",
		description: project.description || "",
	});
}

function cancelEditProject() {
	setEditingProject(null);
	setProjectForm({
		name: "",
		description: "",
	});
}

async function saveProjectChanges() {
	if (!projectForm.name.trim() || !editingProject) return;

	const updatedProject = {
		...editingProject,
		name: projectForm.name.trim(),
		description: projectForm.description.trim(),
		updatedAt: new Date().toISOString(),
	};

	setProjectSaving(true);

	try {
		await updateProject(updatedProject);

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
    if (projects.length <= 1) {
      window.alert("You must keep at least one project.");
      return;
    }

    const confirmed = window.confirm(
      `Delete "${project.name}" and all its folders and memories? This cannot be undone.`
    );

    if (!confirmed) return;

    try {
      const database = await openMemoryDatabase();
      const transaction = database.transaction(
        [STORES.MEMORIES],
        "readonly"
      );
      const completed = transactionToPromise(transaction);

      const memoriesToDelete = await requestToPromise(
        transaction.objectStore(STORES.MEMORIES)
          .index("projectId")
          .count(project.id)
      );

      await completed;

      await deleteProject(project.id);

      setTotalMemories((current) =>
        Math.max(0, current - memoriesToDelete)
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

          <button
            className="nav-item"
            onClick={createProject}
          >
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
                    <Folder className="project-indicator" aria-hidden="true" />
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
				selectedProject={selectedProject}
				setSelectedProject={setSelectedProject}
				currentProject={currentProject}
				projects={projects}
			/>
		) : (
			<div className="page-content">
				{editingProject ? (
					<section className="memory-editor">
						<div className="memory-editor-heading">
							<h2>Edit Project</h2>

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
								onClick={saveProjectChanges}
								disabled={!projectForm.name.trim() || projectSaving}
							>
								{projectSaving ? "Saving..." : "Save Changes"}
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
							/>
						)}

						{page.startsWith("project:") && currentProject && (
							<MemoryPage
								title={currentProject.name}
								description={currentProject.description || "Project memory space."}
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
        
        <div className="stat-card">
          <div className="stat-icon">
            <Activity aria-hidden="true" />
          </div>
          <p>Recent Activity</p>
          <h2>0</h2>
          <span>No recent changes</span>
        </div>
      </div>

      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>Your Projects</h2>
            <p className="muted">
              Open a project to manage its memories.
            </p>
          </div>
        </div>

        <div className="quick-grid">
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
        </div>
      </section>
    </>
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
        <div className="empty-icon"><Database aria-hidden="true" /></div>
        <h2>{title} is not configured yet</h2>
        <p>
          This section is part of the PMM interface.
          Its functionality will be added in a later step.
        </p>
      </div>
    </>
  );
}

function SettingsPage({
  scope,
  setScope,
  selectedProject,
  setSelectedProject,
  currentProject,
  projects,
}) {

  return (
    <div className="settings-layout">
      <aside className="settings-sidebar">
        <p className="settings-label">SETTINGS</p>

        <button
          className={`settings-nav-item ${
            scope === "Global" ? "selected" : ""
          }`}
          onClick={() => setScope("Global")}
        >
          <Settings aria-hidden="true" /> Global Settings
        </button>

        <div className="settings-divider" />

        <p className="settings-label">PROJECT SETTINGS</p>

        <select
          className="project-select"
          value={selectedProject}
          onChange={(event) => setSelectedProject(event.target.value)}
        >
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>

        <button
          className={`settings-nav-item ${
            scope === "Project" ? "selected" : ""
          }`}
          onClick={() => setScope("Project")}
        >
          <FolderCog aria-hidden="true" /> Project Settings
        </button>
      </aside>

      <section className="settings-content">
        <p className="settings-label"><Workflow aria-hidden="true" /> CONFIGURATION</p>
        <h1>{scope === "Global" ? "Global Settings" : "Project Settings"}</h1>

        <p className="settings-description">
          {scope === "Global"
            ? "Manage settings that apply across your entire PMM workspace."
            : `Configure settings for ${currentProject?.name || "your project"}.`}
        </p>

        <div className="settings-group">
          <h2>General</h2>

          <div className="setting-row">
            <div>
              <strong>
                {scope === "Global" ? "Workspace name" : "Project name"}
              </strong>
              <p>
                {scope === "Global"
                  ? "The name of your PMM workspace."
                  : "The name used to identify this project."}
              </p>
            </div>

            <input
              className="settings-input"
              defaultValue={
                scope === "Global"
                  ? "My Workspace"
                  : currentProject?.name
              }
            />
          </div>

          <div className="setting-row">
            <div>
              <strong>Memory format</strong>
              <p>Choose how memory data is organized.</p>
            </div>

            <select className="settings-input" defaultValue="json-markdown">
              <option value="json-markdown">JSON + Markdown</option>
              <option value="json">JSON</option>
              <option value="markdown">Markdown</option>
            </select>
          </div>
        </div>

        <div className="settings-group">
          <h2>Storage</h2>

          <div className="setting-row">
            <div>
              <strong>Storage provider</strong>
              <p>Choose where memory data is stored.</p>
            </div>
            <span className="coming-soon">Not configured</span>
          </div>
        </div>

        <div className="settings-footer">
          <span>Changes are currently preview-only.</span>
          <button className="save-button" disabled>
            Save changes
          </button>
        </div>
      </section>
    </div>
  );
}

export default App;

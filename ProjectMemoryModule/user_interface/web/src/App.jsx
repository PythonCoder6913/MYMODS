
import { useState } from "react";
import {
  Activity,
  ArrowRight,
  Brain,
  ChevronDown,
  ChevronRight,
  Database,
  Folder,
  FolderCog,
  History,
  LayoutDashboard,
  Plug,
  Plus,
  Settings,
  Workflow,
} from "lucide-react";
import "./App.css";

const projects = [
  {
    id: "project-1",
    name: "MYMODS",
    description: "Personal development projects",
  },
  {
    id: "project-2",
    name: "Science Notes",
    description: "Science and learning notes",
  },
];

const navigation = [
  { label: "Dashboard", icon: LayoutDashboard },
  { label: "Global Memory", icon: Brain },
];

const management = [
  { label: "Storage", icon: Database },
  { label: "Versioning & Recovery", icon: History },
  { label: "Connections", icon: Plug },
];

function App() {
  const [page, setPage] = useState("Dashboard");
  const [settingsScope, setSettingsScope] = useState("Global");
  const [selectedProject, setSelectedProject] = useState("project-1");
  const [projectsExpanded, setProjectsExpanded] = useState(true);

  const currentProject = projects.find(
    (project) => project.id === selectedProject
  );

  const isSettings = page === "Settings";

  function navigate(nextPage) {
    setPage(nextPage);
  }

  function openProject(project) {
    setSelectedProject(project.id);
    navigate(`project:${project.id}`);
  }

  const pageTitle = page.startsWith("project:")
    ? currentProject?.name || "Project Memory"
    : page;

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

          {navigation.map((item) => (
            <button
              key={item.label}
              className={`nav-item ${
                page === item.label ? "active" : ""
              }`}
              onClick={() => navigate(item.label)}
            >
              <item.icon aria-hidden="true" />
              {item.label}
            </button>
          ))}

          <p className="nav-label project-label">PROJECTS</p>

          <button
            className={`nav-item ${
              page.startsWith("project:") ? "active" : ""
            }`}
            onClick={() => setProjectsExpanded(!projectsExpanded)}
            aria-expanded={projectsExpanded}
          >
            <Folder aria-hidden="true" />
            <span className="nav-item-text">Projects</span>
            <span className="nav-chevron">
              {projectsExpanded ? <ChevronDown /> : <ChevronRight />}
            </span>
          </button>

          {projectsExpanded && (
            <div className="project-list">
              {projects.map((project) => (
                <button
                  key={project.id}
                  className={`nav-item project-item ${
                    page === `project:${project.id}` ? "active" : ""
                  }`}
                  onClick={() => openProject(project)}
                >
                  <Folder className="project-indicator" aria-hidden="true" />
                  {project.name}
                </button>
              ))}
            </div>
          )}

          <p className="nav-label project-label">MANAGEMENT</p>

          {management.map((item) => (
            <button
              key={item.label}
              className={`nav-item ${
                page === item.label ? "active" : ""
              }`}
              onClick={() => navigate(item.label)}
            >
              <item.icon aria-hidden="true" />
              {item.label}
            </button>
          ))}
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
          />
        ) : (
          <div className="page-content">
            {page === "Dashboard" && (
              <Dashboard navigate={navigate} />
            )}

            {page === "Global Memory" && (
              <MemoryPage
                title="Global Memory"
                description="Memory available across all your projects."
              />
            )}

            {page.startsWith("project:") && (
              <MemoryPage
                title={currentProject?.name || "Project Memory"}
                description={
                  currentProject?.description || "Project memory space."
                }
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
          </div>
        )}
      </main>
    </div>
  );
}

function Dashboard({ navigate }) {
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">OVERVIEW</p>
          <h1>Welcome to PMM</h1>
          <p className="muted">
            Your memory, organized in one place.
          </p>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-icon"><Brain aria-hidden="true" /></div>
          <p>Global Memories</p>
          <h2>0</h2>
          <span>Shared across projects</span>
        </div>

        <div className="stat-card">
          <div className="stat-icon"><Folder aria-hidden="true" /></div>
          <p>Projects</p>
          <h2>2</h2>
          <span>Organized workspaces</span>
        </div>

        <div className="stat-card">
          <div className="stat-icon"><Activity aria-hidden="true" /></div>
          <p>Recent Activity</p>
          <h2>0</h2>
          <span>No recent changes</span>
        </div>
      </div>

      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>Quick access</h2>
            <p className="muted">Jump into your memory spaces.</p>
          </div>
        </div>

        <div className="quick-grid">
          <button
            className="quick-card"
            onClick={() => navigate("Global Memory")}
          >
            <span className="quick-icon"><Brain aria-hidden="true" /></span>
            <strong>Global Memory</strong>
            <span>Manage your shared memories</span>
            <span className="quick-arrow"><ArrowRight aria-hidden="true" /></span>
          </button>

          <button
            className="quick-card"
            onClick={() => navigate("project:project-1")}
          >
            <span className="quick-icon"><Folder aria-hidden="true" /></span>
            <strong>MYMODS</strong>
            <span>Open project memory</span>
            <span className="quick-arrow"><ArrowRight aria-hidden="true" /></span>
          </button>
        </div>
      </section>
    </>
  );
}

function MemoryPage({ title, description }) {
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">MEMORY SPACE</p>
          <h1>{title}</h1>
          <p className="muted">{description}</p>
        </div>

        <button className="primary-button" disabled>
          + New Memory
        </button>
      </div>

      <div className="empty-state">
        <div className="empty-icon"><Brain aria-hidden="true" /></div>
        <h2>No memories yet</h2>
        <p>
          This space is currently empty. Your memories will appear here
          when memory management is connected.
        </p>
      </div>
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

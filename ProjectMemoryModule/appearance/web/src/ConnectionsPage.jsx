import { useEffect, useMemo, useState } from "react";
import {
	Bot, Plug, Plus, Search, ArrowLeft, Pencil, Trash2, ShieldCheck,
	Globe, Server, CircleHelp, KeyRound, Copy, RefreshCw
} from "lucide-react";
import { projectRepository } from "../../../storage/web/projectRepository";
import { memoryRepository } from "../../../storage/web/memoryRepository";
import { getAllConnections, saveConnection, removeConnection } from "../../../connection/web/connectionRepository";
import "./ConnectionsPage.css";
import CloudPairingPanel from "./CloudPairingPanel";
import CredentialManagementPanel from "./CredentialManagementPanel";
import CloudWorkspaceSyncPanel from "./CloudWorkspaceSyncPanel";

const CATALOG = [
	{ id: "chatgpt", name: "ChatGPT", category: "ai", description: "Connect ChatGPT through a compatible MCP endpoint.", protocol: "mcp", icon: Bot },
	{ id: "claude", name: "Claude", category: "ai", description: "Connect Claude through MCP or another supported protocol.", protocol: "mcp", icon: Bot },
	{ id: "generic-ai", name: "Other AI client", category: "ai", description: "Configure another AI client or assistant.", protocol: "mcp", icon: Bot },
	{ id: "generic-service", name: "External service", category: "service", description: "Connect an application or service to PMM.", protocol: "rest", icon: Plug }
];

const EMPTY_FORM = {
	name: "",
	description: "",
	category: "ai",
	source: "custom",
	catalogId: "",
	protocol: "mcp",
	endpoint: "",
	authType: "none",
	scopeMode: "all",
	projectIds: [],
	folderIds: [],
	memoryIds: [],
	permissions: { read: true, change: false },
	retrievalMode: "automatic",
	topK: 5
};

function validateEndpoint(value, protocol, catalogId) {
	if ((protocol === "sdk" || catalogId === "chatgpt") && !value.trim()) return "";
	if (!value.trim()) return "An endpoint or connection address is required.";
	try {
		const url = new URL(value);
		if (url.protocol !== "https:") return "Remote connection endpoints must use HTTPS.";
		return "";
	} catch {
		return "Enter a valid HTTPS endpoint.";
	}
}

export default function ConnectionsPage() {
	const [connections, setConnections] = useState([]);
	const [projects, setProjects] = useState([]);
	const [memories, setMemories] = useState([]);
	const [folders, setFolders] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [search, setSearch] = useState("");
	const [view, setView] = useState("catalog");
	const [categoryFilter, setCategoryFilter] = useState("all");
	const [form, setForm] = useState(EMPTY_FORM);
	const [editingId, setEditingId] = useState("");
	const [saving, setSaving] = useState(false);
	const [formError, setFormError] = useState("");
	const [bridgeUrl, setBridgeUrl] = useState("http://127.0.0.1:8787");
	const [bridgeSyncToken, setBridgeSyncToken] = useState("");
	const [bridgeSyncBusy, setBridgeSyncBusy] = useState(false);
	const [bridgeError, setBridgeError] = useState("");
	const [bridgeResult, setBridgeResult] = useState(null);

	async function refresh() {
		try {
			const [saved, loadedProjects] = await Promise.all([
				getAllConnections(),
				projectRepository.getAll()
			]);
			const [memoryGroups, folderGroups] = await Promise.all([
				Promise.all(loadedProjects.map((project) => memoryRepository.getAllMemories(project.id))),
				Promise.all(loadedProjects.map((project) => memoryRepository.getAllFolders(project.id)))
			]);
			setError("");
			setConnections(saved);
			setProjects(loadedProjects);
			setMemories(memoryGroups.flat());
			setFolders(folderGroups.flat());
		} catch (loadError) {
			console.error("Failed to load Connections:", loadError);
			setError(loadError.message || "Could not load Connections.");
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		let active = true;
		Promise.resolve().then(() => {
			if (active) return refresh();
			return undefined;
		});
		return () => { active = false; };
	}, []);

	const filteredCatalog = useMemo(() => CATALOG.filter((item) => {
		const matchesCategory = categoryFilter === "all" || item.category === categoryFilter;
		const query = search.trim().toLowerCase();
		const matchesSearch = !query || [item.name, item.description, item.category, item.protocol].join(" ").toLowerCase().includes(query);
		return matchesCategory && matchesSearch;
	}), [categoryFilter, search]);

	function startCreate(item = null) {
		setEditingId("");
		setFormError("");
		setForm({
			...EMPTY_FORM,
			name: item?.name || "",
			description: item?.description || "",
			category: item?.category || "ai",
			source: item ? "builtin" : "custom",
			catalogId: item?.id || "",
			protocol: item?.protocol || "mcp"
		});
		setView("editor");
	}

	function startEdit(connection) {
		setEditingId(connection.id);
		setFormError("");
		setForm({
			...EMPTY_FORM,
			...connection,
			projectIds: connection.projectIds || [],
			folderIds: connection.folderIds || [],
			memoryIds: connection.memoryIds || [],
			permissions: { read: true, change: false, ...(connection.permissions || {}) }
		});
		setView("editor");
	}

	function updateForm(key, value) {
		setForm((current) => ({ ...current, [key]: value }));
	}

	function toggleScopeItem(key, id) {
		setForm((current) => {
			const values = current[key] || [];
			return { ...current, [key]: values.includes(id) ? values.filter((item) => item !== id) : [...values, id] };
		});
	}

	async function handleSave(event) {
		event.preventDefault();
		setFormError("");
		if (!form.name.trim()) {
			setFormError("Give this connection a name.");
			return;
		}
		if (form.scopeMode === "projects" && !form.projectIds.length) {
			setFormError("Choose a project for this connection.");
			return;
		}
		if (form.scopeMode === "folders" && !form.folderIds.length) {
			setFormError("Choose a folder for this connection.");
			return;
		}
		if (form.scopeMode === "memories" && !form.memoryIds.length) {
			setFormError("Choose a memory for this connection.");
			return;
		}
		const endpointError = validateEndpoint(form.endpoint, form.protocol, form.catalogId);
		if (endpointError) {
			setFormError(endpointError);
			return;
		}
		if (!form.permissions.read && !form.permissions.change) {
			setFormError("Choose at least one permission.");
			return;
		}
		setSaving(true);
		try {
			await saveConnection({
				...form,
				id: editingId || undefined,
				projectIds: form.scopeMode === "projects" ? form.projectIds : [],
				folderIds: form.scopeMode === "folders" ? form.folderIds : [],
				memoryIds: form.scopeMode === "memories" ? form.memoryIds : [],
				status: "configured"
			});
			await refresh();
			setView("list");
		} catch (saveError) {
			setFormError(saveError.message || "Could not save this connection.");
		} finally {
			setSaving(false);
		}
	}

	async function handleBridgeSync() {
		setBridgeError("");
		setBridgeResult(null);
		let base;
		try {
			base = new URL(bridgeUrl.trim());
			if (!["http:", "https:"].includes(base.protocol)) {
				throw new Error("The bridge address must use HTTP or HTTPS.");
			}
			if (!bridgeSyncToken.trim()) throw new Error("Paste the bridge sync token printed by the local server.");
		} catch (validationError) {
			setBridgeError(validationError.message || "Enter a valid local bridge URL.");
			return;
		}

		setBridgeSyncBusy(true);
		try {
			const loadedProjects = await projectRepository.getAll();
			const groups = await Promise.all(loadedProjects.map(async (project) => {
				const [projectFolders, projectMemories] = await Promise.all([
					memoryRepository.getAllFolders(project.id),
					memoryRepository.getAllMemories(project.id)
				]);
				return { folders: projectFolders, memories: projectMemories };
			}));
			const response = await fetch(new URL("/sync", base).toString(), {
				method: "POST",
				mode: "cors",
				credentials: "omit",
				redirect: "error",
				headers: {
					"Content-Type": "application/json",
					"Authorization": "Bearer " + bridgeSyncToken.trim()
				},
				body: JSON.stringify({
					workspace: {
						projects: loadedProjects,
						folders: groups.flatMap((group) => group.folders),
						memories: groups.flatMap((group) => group.memories)
					},
					connections: connections.filter((connection) => connection.protocol === "mcp" && connection.permissions?.read)
				})
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || "Bridge sync failed with HTTP " + response.status + ".");
			setBridgeResult(result);
			setBridgeSyncToken("");
		} catch (syncError) {
			setBridgeError(syncError.message || "Could not synchronize with the local bridge.");
		} finally {
			setBridgeSyncBusy(false);
		}
	}

	async function handleRemove(connection) {
		if (!window.confirm("Remove the saved configuration for " + connection.name + "? This does not revoke access at the external service.")) return;
		try {
			await removeConnection(connection.id);
			await refresh();
		} catch (removeError) {
			setError(removeError.message || "Could not remove connection.");
		}
	}

	const visibleConnections = connections.filter((connection) => {
		const query = search.trim().toLowerCase();
		return !query || [connection.name, connection.description, connection.protocol, connection.category].join(" ").toLowerCase().includes(query);
	});

	if (view === "editor") {
		return (
			<div className="connections-page">
				<div className="connections-heading">
					<button className="connections-back" onClick={() => setView("catalog")}><ArrowLeft size={16} /> Back to Connections</button>
					<p className="eyebrow">CONNECTION CONFIGURATION</p>
					<h1>{editingId ? "Edit connection" : "Add connection"}</h1>
					<p className="muted">Configure how an external client is intended to access PMM.</p>
				</div>
				<form className="connection-editor" onSubmit={handleSave}>
					<section className="connection-editor-section">
						<h2>Connection details</h2>
						<label className="connection-wide-field">Name<input value={form.name} onChange={(event) => updateForm("name", event.target.value)} placeholder="Give this connection a name" maxLength={80} /></label>
						<label className="connection-wide-field">Description<textarea value={form.description || ""} onChange={(event) => updateForm("description", event.target.value)} placeholder="What is this connection for?" rows={3} /></label>
					</section>

					<section className="connection-editor-section">
						<h2>Range</h2>
						<div className="connection-scope-options connection-scope-options-vertical">
							<label><input type="radio" name="connection-range" checked={form.scopeMode === "all"} onChange={() => updateForm("scopeMode", "all")} /> Entire workspace</label>
							<label><input type="radio" name="connection-range" checked={form.scopeMode === "projects"} onChange={() => updateForm("scopeMode", "projects")} /> Only selected project</label>
							<label><input type="radio" name="connection-range" checked={form.scopeMode === "folders"} onChange={() => updateForm("scopeMode", "folders")} /> Only selected folder</label>
							<label><input type="radio" name="connection-range" checked={form.scopeMode === "memories"} onChange={() => updateForm("scopeMode", "memories")} /> Only selected memory</label>
						</div>
						{form.scopeMode === "projects" && (
							<label className="connection-wide-field">Project
								<select value={form.projectIds[0] || ""} onChange={(event) => updateForm("projectIds", event.target.value ? [event.target.value] : [])}>
									<option value="">Choose a project</option>
									{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
								</select>
								{projects.length === 0 && <small className="connection-empty-hint">No project</small>}
							</label>
						)}
						{form.scopeMode === "folders" && (
							<label className="connection-wide-field">Folder
								<select value={form.folderIds[0] || ""} onChange={(event) => updateForm("folderIds", event.target.value ? [event.target.value] : [])}>
									<option value="">Choose a folder</option>
									{folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name || "Untitled Folder"}{projects.find((project) => project.id === folder.projectId)?.name ? " · " + projects.find((project) => project.id === folder.projectId).name : ""}</option>)}
								</select>
								{folders.length === 0 && <small className="connection-empty-hint">No folder</small>}
							</label>
						)}
						{form.scopeMode === "memories" && (
							<label className="connection-wide-field">Memory
								<select value={form.memoryIds[0] || ""} onChange={(event) => updateForm("memoryIds", event.target.value ? [event.target.value] : [])}>
									<option value="">Choose a memory</option>
									{memories.map((memory) => <option key={memory.id} value={memory.id}>{memory.title || "Untitled Memory"}</option>)}
								</select>
								{memories.length === 0 && <small className="connection-empty-hint">No memory</small>}
							</label>
						)}
					</section>

					<section className="connection-editor-section">
						<h2>Permission</h2>
						<div className="connection-permissions">
							<label><input type="checkbox" checked={form.permissions.read} onChange={(event) => updateForm("permissions", { ...form.permissions, read: event.target.checked })} /><span><strong>Read</strong></span></label>
							<label title="Edit access is not available until scoped write support is added."><input type="checkbox" checked={false} disabled /><span><strong>Edit</strong><small>Not available yet</small></span></label>
						</div>
					</section>
					{formError && <p className="connection-form-error">{formError}</p>}
					<div className="connection-editor-actions"><button type="button" className="secondary-button" onClick={() => setView("catalog")}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving..." : "Save connection"}</button></div>
				</form>
			</div>
		);
	}

	return (
		<div className="connections-page">
			<div className="connections-heading">
				<div>
					<p className="eyebrow">INTEGRATIONS</p>
					<h1>Connections</h1>
					<p className="muted">Connect AI clients and external services to your PMM workspace.</p>
				</div>
				<button className="primary-button" onClick={() => startCreate()}><Plus size={17} /> Add custom</button>
			</div>

			<CloudWorkspaceSyncPanel projects={projects} memories={memories} />
			<CloudPairingPanel projects={projects} memories={memories} />
			<CredentialManagementPanel />

			<section className="connection-bridge-panel">
					<div className="connection-section-heading">
						<h2><KeyRound size={17} /> Local MCP Bridge</h2>
						<p>Sync a workspace snapshot to the local bridge and issue separate access tokens for saved MCP connections.</p>
					</div>
					<div className="connection-bridge-form">
						<label>Local bridge URL<input value={bridgeUrl} onChange={(event) => setBridgeUrl(event.target.value)} placeholder="https://your-codespace-8787.app.github.dev" /></label>
						<label>One-time sync token<input type="password" value={bridgeSyncToken} onChange={(event) => setBridgeSyncToken(event.target.value)} placeholder="Paste token from the bridge terminal" autoComplete="off" /></label>
						<button className="primary-button" onClick={handleBridgeSync} disabled={bridgeSyncBusy || !connections.some((connection) => connection.protocol === "mcp" && connection.permissions?.read)}>
							<RefreshCw size={15} /> {bridgeSyncBusy ? "Syncing..." : "Sync workspace"}
						</button>
					</div>
					<p className="connection-note"><ShieldCheck size={15} /> Sync sends a copy of Projects, Folders and Memories to your own computer. The sync token is not saved by PMM. Only Read-enabled MCP connections receive client tokens.</p>
					{bridgeError && <p className="connection-form-error">{bridgeError}</p>}
					{bridgeResult && (
						<div className="connection-bridge-results">
							<strong>Bridge synchronized</strong>
							<span>{bridgeResult.counts?.projects || 0} Projects · {bridgeResult.counts?.folders || 0} Folders · {bridgeResult.counts?.memories || 0} Memories</span>
							{Object.entries(bridgeResult.connectionTokens || {}).map(([connectionId, token]) => {
								const connection = connections.find((item) => item.id === connectionId);
								const endpoint = new URL("/mcp/" + encodeURIComponent(connectionId), bridgeUrl).toString();
								return <div className="connection-bridge-token" key={connectionId}>
									<div><strong>{connection?.name || connectionId}</strong><small>{endpoint}</small><code>{token}</code></div>
									<button type="button" title="Copy MCP endpoint and token" onClick={() => navigator.clipboard.writeText("Endpoint: " + endpoint + "\nAuthorization: Bearer " + token)}><Copy size={15} /> Copy setup</button>
								</div>;
							})}
							<p className="connection-note">Save these client tokens now. They are shown only after sync; the next sync rotates and revokes them.</p>
						</div>
					)}
			</section>

			<div className="connections-tabs">
				<button className={view === "catalog" ? "selected" : ""} onClick={() => setView("catalog")}>Available connections</button>
				<button className={view === "list" ? "selected" : ""} onClick={() => setView("list")}>My connections <span>{connections.length}</span></button>
			</div>

			<div className="connections-toolbar">
				<div className="connections-search"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={view === "list" ? "Search saved connections..." : "Search connection catalog..."} /></div>
				<div className="connections-filter"><button className={categoryFilter === "all" ? "selected" : ""} onClick={() => setCategoryFilter("all")}>All</button><button className={categoryFilter === "ai" ? "selected" : ""} onClick={() => setCategoryFilter("ai")}>AI</button><button className={categoryFilter === "service" ? "selected" : ""} onClick={() => setCategoryFilter("service")}>Services</button></div>
			</div>

			{error && <p className="connection-form-error">{error}</p>}
			{loading ? <div className="connection-empty">Loading Connections...</div> : view === "catalog" ? (
				<>
					<div className="connection-section-heading"><h2>Built-in setup profiles</h2><p>Guided configuration templates. Availability depends on the external client's supported protocols and account features.</p></div>
					<div className="connection-catalog-grid">
						{filteredCatalog.map((item) => {
							const Icon = item.icon;
							return <article className="connection-catalog-card" key={item.id}><div className="connection-card-icon"><Icon size={21} /></div><span className="connection-card-type">{item.category === "ai" ? "AI CLIENT" : "SERVICE"}</span><h3>{item.name}</h3><p>{item.description}</p><button className="secondary-button" onClick={() => startCreate(item)}>Configure <ArrowLeft size={14} /></button></article>;
						})}
						<button className="connection-custom-card" onClick={() => startCreate()}><Plus size={22} /><strong>Add custom connection</strong><span>Define your own client, service and protocol.</span></button>
					</div>
					<div className="connection-protocol-note"><Globe size={17} /><p><strong>Protocol-independent by design.</strong> MCP, REST and SDK are configured separately from the client identity, so new adapters can be added without changing saved connection scopes.</p></div>
				</>
			) : (
				<>
					<div className="connection-section-heading"><h2>Saved connections</h2><p>These are saved local configurations, not active remote sessions.</p></div>
					{visibleConnections.length === 0 ? <div className="connection-empty"><Plug size={28} /><strong>No saved connections yet</strong><span>Choose a built-in setup profile or add a custom connection.</span><button className="primary-button" onClick={() => setView("catalog")}>Browse catalog</button></div> : (
						<div className="connection-saved-list">
							{visibleConnections.map((connection) => <article className="connection-saved-card" key={connection.id}><div className="connection-card-icon"><Server size={20} /></div><div className="connection-saved-main"><strong>{connection.name}</strong><span>{connection.category === "ai" ? "AI client" : "External service"} · {connection.protocol.toUpperCase()} · {connection.scopeMode === "all" ? "Entire workspace" : connection.scopeMode === "projects" ? "Selected project" : connection.scopeMode === "folders" ? "Selected folder" : "Selected memory"}</span><small><span className="connection-status-dot" /> Configuration saved · Not connected</small></div><div className="connection-saved-actions"><button title="Edit configuration" onClick={() => startEdit(connection)}><Pencil size={16} /></button><button title="Remove configuration" onClick={() => handleRemove(connection)}><Trash2 size={16} /></button></div></article>)}
						</div>
					)}
				</>
			)}
		</div>
	);
}

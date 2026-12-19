import { useEffect, useMemo, useState } from "react";
import {
	Bot, Plug, Plus, Search, ArrowLeft, Pencil, Trash2, ShieldCheck,
	Globe, Server, Code2, Check, CircleHelp, X, KeyRound, Copy, RefreshCw
} from "lucide-react";
import { projectRepository } from "./storage/projectRepository";
import { memoryRepository } from "./storage/memoryRepository";
import { getAllConnections, saveConnection, removeConnection } from "./storage/connectionRepository";
import "./ConnectionsPage.css";

const CATALOG = [
	{ id: "chatgpt", name: "ChatGPT", category: "ai", description: "Connect ChatGPT through a compatible MCP endpoint.", protocol: "mcp", icon: Bot },
	{ id: "claude", name: "Claude", category: "ai", description: "Connect Claude through MCP or another supported protocol.", protocol: "mcp", icon: Bot },
	{ id: "generic-ai", name: "Other AI client", category: "ai", description: "Configure another AI client or assistant.", protocol: "mcp", icon: Bot },
	{ id: "generic-service", name: "External service", category: "service", description: "Connect an application or service to PMM.", protocol: "rest", icon: Plug }
];

const EMPTY_FORM = {
	name: "",
	category: "ai",
	source: "custom",
	catalogId: "",
	protocol: "mcp",
	endpoint: "",
	authType: "none",
	scopeMode: "all",
	projectIds: [],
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
		setLoading(true);
		setError("");
		try {
			const [saved, loadedProjects] = await Promise.all([
				getAllConnections(),
				projectRepository.getAll()
			]);
			const memoryGroups = await Promise.all(loadedProjects.map((project) => memoryRepository.getAllMemories(project.id)));
			setConnections(saved);
			setProjects(loadedProjects);
			setMemories(memoryGroups.flat());
		} catch (loadError) {
			console.error("Failed to load Connections:", loadError);
			setError(loadError.message || "Could not load Connections.");
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => { refresh(); }, []);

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
		setForm({ ...EMPTY_FORM, ...connection, permissions: { read: true, change: false, ...(connection.permissions || {}) } });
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
			setFormError("Choose at least one Project for this connection.");
			return;
		}
		if (form.scopeMode === "memories" && !form.memoryIds.length) {
			setFormError("Choose at least one Memory for this connection.");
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
			const localBridge = base.protocol === "http:" && ["127.0.0.1", "localhost"].includes(base.hostname);
			const codespacesBridge = base.protocol === "https:" && base.hostname.endsWith(".app.github.dev");
			const cloudflareQuickTunnel = base.protocol === "https:" && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.trycloudflare\\.com$/i.test(base.hostname);
			if ((!localBridge && !codespacesBridge && !cloudflareQuickTunnel) || base.username || base.password || base.search || base.hash || (base.pathname !== "/" && base.pathname !== "")) {
				throw new Error("Use a local HTTP address or an HTTPS Codespaces (.app.github.dev) or Cloudflare Quick Tunnel (.trycloudflare.com) URL.");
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
		return !query || [connection.name, connection.protocol, connection.category].join(" ").toLowerCase().includes(query);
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
						<div className="connection-form-grid">
							<label>Connection name<input value={form.name} onChange={(event) => updateForm("name", event.target.value)} placeholder="e.g. My ChatGPT connection" /></label>
							<label>Connection category<select value={form.category} onChange={(event) => updateForm("category", event.target.value)}><option value="ai">AI client</option><option value="service">External service</option></select></label>
							<label>Protocol<select value={form.protocol} onChange={(event) => updateForm("protocol", event.target.value)}><option value="mcp">MCP</option><option value="rest">REST API</option><option value="sdk">SDK</option></select></label>
							<label>Authentication<select value={form.authType} onChange={(event) => updateForm("authType", event.target.value)}><option value="none">Not configured</option><option value="oauth2">OAuth 2.0</option><option value="api-key">API key</option><option value="token">Access token</option></select></label>
						</div>
						<label className="connection-wide-field">Endpoint URL{form.catalogId === "chatgpt" && <span className="muted"> (optional during initial setup)</span>}<input value={form.endpoint} onChange={(event) => updateForm("endpoint", event.target.value)} placeholder={form.catalogId === "chatgpt" ? "Leave blank until Local MCP Bridge is synchronized" : "https://example.com/mcp"} /></label>
						{form.catalogId === "chatgpt" && <p className="connection-note"><CircleHelp size={15} /> For ChatGPT, save this profile first. After syncing the Local MCP Bridge, PMM will generate the MCP endpoint and a separate access token. ChatGPT must then connect through a supported HTTPS endpoint or Secure MCP Tunnel.</p>}
						<p className="connection-note"><CircleHelp size={15} /> Saving this form stores configuration only. It does not establish a live connection or store credentials.</p>
					</section>

					<section className="connection-editor-section">
						<h2>Memory access scope</h2>
						<p className="muted">Choose exactly which Local memories this connection may access.</p>
						<div className="connection-scope-options">
							<label><input type="radio" name="scope" checked={form.scopeMode === "all"} onChange={() => updateForm("scopeMode", "all")} /> Entire workspace</label>
							<label><input type="radio" name="scope" checked={form.scopeMode === "projects"} onChange={() => updateForm("scopeMode", "projects")} /> Selected Projects</label>
							<label><input type="radio" name="scope" checked={form.scopeMode === "memories"} onChange={() => updateForm("scopeMode", "memories")} /> Selected Memories</label>
						</div>
						{form.scopeMode === "projects" && (
							<div className="connection-choice-list">
								{projects.length === 0 ? <p className="muted">No Projects exist yet.</p> : projects.map((project) => (
									<label key={project.id}><input type="checkbox" checked={form.projectIds.includes(project.id)} onChange={() => toggleScopeItem("projectIds", project.id)} /><span><strong>{project.name}</strong><small>{project.description || "No description"}</small></span></label>
								))}
							</div>
						)}
						{form.scopeMode === "memories" && (
							<div className="connection-choice-list">
								{memories.length === 0 ? <p className="muted">No Memories exist yet.</p> : memories.map((memory) => (
									<label key={memory.id}><input type="checkbox" checked={form.memoryIds.includes(memory.id)} onChange={() => toggleScopeItem("memoryIds", memory.id)} /><span><strong>{memory.title}</strong><small>{projects.find((project) => project.id === memory.projectId)?.name || "Unknown Project"}</small></span></label>
								))}
							</div>
						)}
					</section>

					<section className="connection-editor-section">
						<h2>Permissions and retrieval</h2>
						<div className="connection-permissions">
							<label><input type="checkbox" checked={form.permissions.read} onChange={(event) => updateForm("permissions", { ...form.permissions, read: event.target.checked })} /><span><strong>Read</strong><small>Search and retrieve permitted Memories.</small></span></label>
							<label><input type="checkbox" checked={form.permissions.change} onChange={(event) => updateForm("permissions", { ...form.permissions, change: event.target.checked })} /><span><strong>Change</strong><small>Create, update and delete Memories within the permitted scope.</small></span></label>
						</div>
						<div className="connection-form-grid">
							<label>Retrieval behavior<select value={form.retrievalMode} onChange={(event) => updateForm("retrievalMode", event.target.value)}><option value="automatic">Automatic retrieval</option><option value="manual">Only when requested</option></select></label>
							<label>Maximum results<select value={form.topK} onChange={(event) => updateForm("topK", Number(event.target.value))}><option value={3}>3 Memories</option><option value={5}>5 Memories</option><option value={10}>10 Memories</option><option value={20}>20 Memories</option></select></label>
						</div>
						<p className="connection-note"><ShieldCheck size={15} /> Permissions are stored per connection. Automatic retrieval will only work after a real protocol bridge is connected.</p>
					</section>
					{formError && <p className="connection-form-error">{formError}</p>}
					<div className="connection-editor-actions"><button type="button" className="secondary-button" onClick={() => setView("catalog")}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving..." : "Save configuration"}</button></div>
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
							{visibleConnections.map((connection) => <article className="connection-saved-card" key={connection.id}><div className="connection-card-icon"><Server size={20} /></div><div className="connection-saved-main"><strong>{connection.name}</strong><span>{connection.category === "ai" ? "AI client" : "External service"} · {connection.protocol.toUpperCase()} · {connection.scopeMode === "all" ? "Entire workspace" : connection.scopeMode === "projects" ? connection.projectIds.length + " Projects" : connection.memoryIds.length + " Memories"}</span><small><span className="connection-status-dot" /> Configuration saved · Not connected</small></div><div className="connection-saved-actions"><button title="Edit configuration" onClick={() => startEdit(connection)}><Pencil size={16} /></button><button title="Remove configuration" onClick={() => handleRemove(connection)}><Trash2 size={16} /></button></div></article>)}
						</div>
					)}
				</>
			)}
		</div>
	);
}

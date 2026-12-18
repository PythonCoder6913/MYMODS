import { useMemo, useState } from "react";
import { Search, Info, ChevronRight, BookOpen, CircleHelp } from "lucide-react";
import "./HowToUsePage.css";

const topics = [
	{
		id: "getting-started",
		group: "Basics",
		title: "Getting started",
		summary: "A quick tour of PMM and its main areas.",
		keywords: "dashboard projects memories folders history settings",
		content: [
			{ heading: "What is PMM?", body: "Project Memory Module organizes information into Projects, Folders and Memories. Each Project is its own workspace. Global History records workspace changes across projects." },
			{ heading: "Start with a Project", body: "Open Projects in the sidebar and choose New Project. Give it a name, then open it to create folders and memories. You can leave descriptions and memory content empty when the form allows it." },
			{ heading: "Where things live", body: "Dashboard gives you an overview. History shows the workspace change timeline. Settings contains appearance, history configuration and storage/provider management." }
		]
	},
	{
		id: "projects-memories",
		group: "Basics",
		title: "Projects, folders and memories",
		summary: "Understand PMM's basic organization model.",
		keywords: "project folder memory create edit delete organize",
		content: [
			{ heading: "Projects", body: "A Project is the top-level container. Its stable ID stays the same when you rename it." },
			{ heading: "Folders", body: "Folders can be nested inside other folders. Drag a Memory onto a folder to move it. Deleting a folder promotes its child folders to the deleted folder's parent and moves its direct memories to Unfiled." },
			{ heading: "Memories", body: "A Memory is an individual saved item inside a Project. Use a clear title and keep each memory focused on a useful piece of information." }
		]
	},
	{
		id: "global-history",
		group: "Basics",
		title: "Global History and Restore Version",
		summary: "Review changes and restore an earlier state.",
		keywords: "history version checkpoint restore recovery change set",
		content: [
			{ heading: "Global History", body: "History records changes across the whole PMM workspace, not just one Project. A logical operation is stored as a Change Set and may contain multiple events." },
			{ heading: "Restore Version", body: "Restore Version applies the selected Change Set's after-state as a new change. It does not erase or rewrite later history, and unrelated current data is preserved where possible." },
			{ heading: "Checkpoints", body: "A checkpoint is a workspace snapshot that helps PMM reconstruct older versions efficiently. The checkpoint interval is configured in Settings → General → History. Changing it affects future checkpoints." }
		]
	},
	{
		id: "provider-overview",
		group: "Storage providers",
		title: "What is a storage provider?",
		summary: "Learn what a provider does and what it can access.",
		keywords: "provider storage active provider local cloud remote data",
		content: [
			{ heading: "Provider role", body: "A storage provider is an adapter that lets PMM send a workspace backup to another storage service or retrieve it later. PMM uses one active storage provider at a time." },
			{ heading: "Provider is not a PMM workspace", body: "Installing a provider adds an adapter, not your backup data. You still need to Run and Connect it before using its supported actions." },
			{ heading: "Permissions and isolation", body: "A provider declares the permissions it needs. Review and grant only what you understand. JavaScript provider code runs in a restricted sandbox and uses PMM's permission bridge rather than directly accessing the PMM database or browser network APIs. This reduces access, but is not a guarantee that third-party code is trustworthy." }
		]
	},
	{
		id: "add-provider",
		group: "Storage providers",
		title: "How to add and use a provider",
		summary: "Create a .pmm-provider package, install it, run it and use it.",
		keywords: "add install import file zip manifest json provider.js create package upload download connect",
		content: [
			{ heading: "1. What file does PMM expect?", body: "The File installer expects a .pmm-provider file. It is a ZIP archive with a different extension. It is not a random JSON file, a JavaScript file by itself, or a folder renamed to .pmm-provider." },
			{ heading: "2. Package structure", code: "my-provider.pmm-provider\n├── manifest.json\n├── provider.js\n├── assets/          (optional)\n└── integrity.json   (optional)", body: "manifest.json and the runtime entry file are required at the archive root. The runtime entry path must match runtime.entry in the manifest. Optional files can hold icons or integrity metadata; the current installer does not require them." },
			{ heading: "3. What goes in manifest.json?", code: "{\n  \"manifestVersion\": 1,\n  \"id\": \"com.example.my-provider\",\n  \"name\": \"My Storage Provider\",\n  \"version\": \"1.0.0\",\n  \"description\": \"Stores PMM workspace backups\",\n  \"author\": { \"name\": \"Your Name\" },\n  \"runtime\": {\n    \"type\": \"javascript\",\n    \"entry\": \"provider.js\",\n    \"apiVersion\": \"1.0\"\n  },\n  \"capabilities\": {\n    \"upload\": true,\n    \"download\": true,\n    \"sync\": false,\n    \"incrementalSync\": false,\n    \"conflictDetection\": false,\n    \"quotaReporting\": false\n  },\n  \"permissions\": {}\n}", body: "This is a minimal no-network example. The ID should use reverse-domain style and the version must be SemVer, such as 1.0.0. Set a capability to true only when your provider actually implements that feature. For network access, declare the exact HTTPS hostnames under permissions.network.hosts; do not request broad access without a reason." },
			{ heading: "4. What goes in provider.js?", code: "(() => {\n  let connected = false;\n  let savedWorkspace = null;\n\n  globalThis.PMMProvider = {\n    async initialize() {\n      return { name: \"My Storage Provider\" };\n    },\n    async connect() {\n      connected = true;\n      return { connected: true };\n    },\n    async disconnect() {\n      connected = false;\n      return { connected: false };\n    },\n    async upload(bundle) {\n      if (!connected) throw new Error(\"Not connected\");\n      savedWorkspace = bundle;\n      return { ok: true };\n    },\n    async download() {\n      if (!connected) throw new Error(\"Not connected\");\n      if (!savedWorkspace) throw new Error(\"No backup found\");\n      return savedWorkspace;\n    }\n  };\n})();", body: "The entry script must assign an object to globalThis.PMMProvider. The example above is only a learning/demo provider: savedWorkspace exists in memory and disappears when the runtime stops or the page reloads. A real provider must persist the bundle in its intended remote or local storage service. The provider receives the workspace bundle in upload(bundle) and must return a valid bundle from download()." },
			{ heading: "5. Create the .pmm-provider file", body: "Create a folder on your computer, put manifest.json and provider.js directly inside it, then ZIP the contents of that folder. Make sure the ZIP opens directly to manifest.json and provider.js, not to an extra enclosing folder. Rename the resulting .zip file to .pmm-provider. The current installer accepts ZIP stored/deflate entries, up to 5 MB compressed, 12 MB expanded and 100 files; ZIP64 and encrypted ZIPs are not supported." },
			{ heading: "6. Install it in PMM", body: "Open Settings → Storage → Providers, choose Add Provider (or Replace Provider), select File, and choose your .pmm-provider file. PMM inspects the archive and validates the manifest and entry file before installation. Review the provider details and requested permissions before confirming." },
			{ heading: "7. Run and Connect", body: "After installation, press Run to start the provider runtime. Open its Permissions control and grant only the permissions you intend to allow, then Run again if PMM asks you to restart after permission changes. Press Connect and complete the provider's manual credential or OAuth sign-in flow if it declares one." },
			{ heading: "8. Upload and Download", body: "Upload sends the current PMM workspace bundle to the connected provider. Download retrieves a bundle and, after validation and a typed confirmation, replaces the current Local workspace data. Download is not the same as switching providers." },
			{ heading: "9. Replace the active provider", body: "Replacement is a separate migration flow. Stage the new provider, Run and Connect both providers, then start migration. PMM uploads the workspace and Main History to the new provider, downloads it back and compares the result before activating the replacement. Only after activation does PMM ask the old provider to delete its remote copy and disconnect it. If remote deletion fails, the new provider stays active and the old remote data may need manual deletion." },
			{ heading: "Important limitations", body: "The current JavaScript runtime does not provide direct provider network access; providers must use declared permission APIs. OAuth token endpoints must support browser CORS, and browser-only OAuth has limitations. Never put client secrets, passwords or private tokens in manifest.json or provider.js. A provider package is executable third-party code, so inspect its source and permissions before installing." }
		]
	},
	{
		id: "provider-auth",
		group: "Storage providers",
		title: "Provider permissions and sign-in",
		summary: "Understand permissions, manual credentials and OAuth.",
		keywords: "permissions network hosts storage authentication oauth pkce api key password",
		content: [
			{ heading: "Permissions", body: "Permissions are declared in manifest.json and must be granted by the user. Network access is restricted to the HTTPS hostnames declared by the provider. Provider-private storage is separate from PMM workspace data." },
			{ heading: "Manual credentials", body: "A provider can declare fields such as endpoint, username or API key. PMM displays the fields during Connect and passes the submitted values to the provider in memory. Do not place real credentials inside the package." },
			{ heading: "OAuth 2.0", body: "The current browser flow uses Authorization Code with PKCE. The provider must register PMM's callback URL and its token endpoint must support browser CORS. Browser-based clients must not contain a client secret. Refresh-token lifecycle is not currently implemented by this flow." }
		]
	},
	{
		id: "provider-troubleshooting",
		group: "Storage providers",
		title: "Provider troubleshooting",
		summary: "Fix common install, Run, Connect and migration issues.",
		keywords: "error failed install zip invalid manifest run connect permission migration",
		content: [
			{ heading: "File is rejected", body: "Check that the extension is .pmm-provider, the file is a ZIP archive, manifest.json is at the archive root, runtime.entry points to an included file, and the package is within the current size/file limits." },
			{ heading: "Run fails", body: "Check the browser console and provider source. The entry script must assign globalThis.PMMProvider and expose the methods it needs. Provider calls have a timeout, so avoid long-running work inside a single call." },
			{ heading: "Connect fails", body: "Check that connect() returns { connected: true } or { ok: true }. For network calls, verify the hostname is declared and granted, the URL uses HTTPS on the supported port, and the server allows the request." },
			{ heading: "Migration cannot start", body: "The current provider must be running and connected and must support download. The staged provider must be JavaScript-based, running and connected, and declare upload and download capabilities." }
		]
	},
	{
		id: "local-mcp-bridge",
		group: "Connections",
		title: "Set up the Local MCP Bridge",
		summary: "Connect a local MCP client to a scoped PMM snapshot.",
		keywords: "mcp bridge localhost sync token bearer chatgpt claude endpoint authentication",
		content: [
			{ heading: "What the bridge does", body: "The optional Node.js bridge runs on your own computer. It exposes an MCP Streamable HTTP endpoint on 127.0.0.1 and gives each saved MCP connection its own bearer token. The current bridge is read-only and works with MCP clients running on the same computer." },
			{ heading: "Start the bridge", body: "Install Node.js 20 or newer. Open a terminal in ProjectMemoryModule/mcp-bridge and run npm start. Keep the terminal running. The server prints a sync token. Treat this token like an administrator password because it can replace the bridge snapshot and issue client tokens." },
			{ heading: "Sync from PMM", body: "Open Connections, then My connections. In Local MCP Bridge, keep the URL as http://127.0.0.1:8787, paste the sync token printed by the server and choose Sync workspace. PMM sends a snapshot of Projects, Folders and Memories to the local bridge. Only saved MCP connections with Read permission receive client tokens." },
			{ heading: "Configure the MCP client", body: "After a successful sync, each eligible connection shows its endpoint and a one-time token. Use the endpoint http://127.0.0.1:8787/mcp/{connectionId} and the Authorization header Bearer {connection-token}. Use Copy setup to copy both values. Keep the client token private. A later sync rotates tokens and revokes the previous ones." },
			{ heading: "Important boundaries", body: "The bridge stores a separate local snapshot in ProjectMemoryModule/mcp-bridge/data/workspace.json. It does not currently write AI changes back into PMM, and its MCP tools are search_memories and get_memory only. Localhost is not reachable by a cloud-hosted AI service. Do not expose this development bridge to the public internet or share the sync token." },
			{ heading: "If sync fails", body: "Make sure the bridge terminal is still running, the URL and port match, and the sync token is current. The default browser origin is https://pythoncoder6913.github.io. If you host PMM elsewhere, start the bridge with PMM_ALLOWED_ORIGIN set to that exact origin. Browser private-network permission or local firewall settings may also block localhost requests." }
		]
	},
	{
		id: "data-safety",
		group: "Storage providers",
		title: "Backups and data safety",
		summary: "Know what Upload, Download and migration change.",
		keywords: "backup restore data safety replace workspace delete remote",
		content: [
			{ heading: "Upload", body: "Upload creates/sends a workspace bundle to the provider. It does not change the current Local workspace." },
			{ heading: "Download", body: "Download replaces the current Local workspace after validation and explicit confirmation. Back up important data before replacing a workspace." },
			{ heading: "Provider replacement", body: "Migration verifies the new provider's copy before switching. If verification fails before activation, the current provider remains active and the old remote copy is not deleted." }
		]
	}
];

function HowToUsePage() {
	const [query, setQuery] = useState("");
	const [selectedId, setSelectedId] = useState("add-provider");
	const normalizedQuery = query.trim().toLowerCase();
	const filteredTopics = useMemo(() => topics.filter((topic) => {
		if (!normalizedQuery) return true;
		const haystack = [topic.title, topic.summary, topic.group, topic.keywords, ...topic.content.flatMap((part) => [part.heading, part.body, part.code || ""])].join(" ").toLowerCase();
		return haystack.includes(normalizedQuery);
	}), [normalizedQuery]);
	const selectedTopic = filteredTopics.find((topic) => topic.id === selectedId) || filteredTopics[0] || null;

	return (
		<div className="how-to-page">
			<header className="how-to-heading">
				<div>
					<p className="eyebrow">DOCUMENTATION</p>
					<h1>How to use PMM</h1>
					<p className="muted">Guides for projects, history and storage providers.</p>
				</div>
				<span className="how-to-heading-icon"><Info size={22} /></span>
			</header>
			<label className="how-to-search">
				<Search size={18} aria-hidden="true" />
				<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search guides, features, or errors..." aria-label="Search help topics" />
				{query && <button type="button" onClick={() => setQuery("")}>Clear</button>}
			</label>
			<div className="how-to-layout">
				<nav className="how-to-topic-list" aria-label="Help topics">
					{filteredTopics.length === 0 ? <p className="how-to-no-results">No guides match “{query}”.</p> : filteredTopics.map((topic) => (
						<button key={topic.id} type="button" className={selectedTopic?.id === topic.id ? "active" : ""} onClick={() => setSelectedId(topic.id)}>
							<span><small>{topic.group}</small><strong>{topic.title}</strong><em>{topic.summary}</em></span>
							<ChevronRight size={16} />
						</button>
					))}
				</nav>
				<article className="how-to-article">
					{selectedTopic ? (
						<>
							<div className="how-to-article-heading">
								<div><span>{selectedTopic.group}</span><h2>{selectedTopic.title}</h2><p>{selectedTopic.summary}</p></div>
								<BookOpen size={21} />
							</div>
							{selectedTopic.content.map((part, index) => (
								<section className="how-to-section" key={part.heading}>
									<h3>{part.heading}</h3>
									<p>{part.body}</p>
									{part.code && <pre><code>{part.code}</code></pre>}
								</section>
							))}
						</>
					) : (
						<div className="how-to-empty"><CircleHelp size={28} /><strong>No matching guide</strong><span>Try a different keyword, such as “provider”, “manifest” or “upload”.</span></div>
					)}
				</article>
			</div>
		</div>
	);
}

export default HowToUsePage;

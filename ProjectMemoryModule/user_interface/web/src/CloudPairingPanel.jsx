import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Copy, KeyRound, ShieldCheck } from "lucide-react";
import { cloudConfig } from "./cloud/cloudConfig";
import { cloudFetch } from "./cloud/supabaseClient";
import { memoryRepository } from "./storage/memoryRepository";

export default function CloudPairingPanel({ projects = [], memories = [] }) {
  const [clientName, setClientName] = useState("");
  const [clientType, setClientType] = useState("mcp");
  const [scopeMode, setScopeMode] = useState("workspace");
  const [selectedProjects, setSelectedProjects] = useState([]);
  const [selectedFolders, setSelectedFolders] = useState([]);
  const [selectedMemories, setSelectedMemories] = useState([]);
  const [allFolders, setAllFolders] = useState([]);

  useEffect(() => {
    let active = true;
    Promise.all(projects.map((project) => memoryRepository.getAllFolders(project.id)))
      .then((groups) => {
        if (active) setAllFolders(groups.flat());
      })
      .catch(() => {
        if (active) setAllFolders([]);
      });
    return () => { active = false; };
  }, [projects]);
  const [permissions, setPermissions] = useState({ read: true, change: false });
  const [pairing, setPairing] = useState(null);
  const [issuedCredential, setIssuedCredential] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const scope = useMemo(() => {
    if (scopeMode === "workspace") return ["workspace:*"];
    if (scopeMode === "projects") return selectedProjects.map((id) => "project:" + id);
    if (scopeMode === "folders") return selectedFolders.map((id) => "folder:" + id);
    return selectedMemories.map((id) => "memory:" + id);
  }, [scopeMode, selectedProjects, selectedFolders, selectedMemories]);

  function toggle(items, id, setter) {
    setter((current) => current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id]);
  }

  async function createPairing(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!cloudConfig.isConfigured) {
      setError("Configure PMM Cloud and sign in from the Cloud account page first.");
      return;
    }
    if (!clientName.trim()) {
      setError("Enter a name for this client.");
      return;
    }
    if (!scope.length) {
      setError(`Choose at least one item in Selected ${scopeMode}.`);
      return;
    }
    const allowedPermissions = Object.entries(permissions)
      .filter(([, enabled]) => enabled)
      .map(([name]) => name);
    if (!allowedPermissions.length) {
      setError("Choose at least one permission.");
      return;
    }

    setBusy(true);
    try {
      const result = await cloudFetch("/v1/pairings", {
        method: "POST",
        body: JSON.stringify({
          clientName: clientName.trim(),
          clientType,
          scope,
          permissions: allowedPermissions
        })
      });
      const createdPairing = { ...result, clientName: clientName.trim(), clientType, approved: false, status: "pending", effectiveStatus: "pending", createdAt: Date.now() };
      setPairing(createdPairing);
      setMessage("Pairing request created. Approve it before handing the exchange details to the client.");
    } catch (requestError) {
      setError(requestError.message || "Could not create pairing request.");
    } finally {
      setBusy(false);
    }
  }

  async function approvePairing() {
    if (!pairing || pairing.approved) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await cloudFetch("/v1/pairings/approve", {
        method: "POST",
        body: JSON.stringify({ id: pairing.id, pairingCode: pairing.pairingCode })
      });
      setPairing((current) => ({ ...current, approved: true }));
      setMessage("Pairing approved. The client can now exchange this one-time code for its credential.");
    } catch (requestError) {
      setError(requestError.message || "Could not approve pairing.");
    } finally {
      setBusy(false);
    }
  }

  async function issueCredentialHere() {
    if (!pairing?.approved || issuedCredential) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await cloudFetch("/v1/pairings/exchange", {
        method: "POST",
        body: JSON.stringify({ id: pairing.id, pairingCode: pairing.pairingCode })
      });
      if (!result.credential) throw new Error("The gateway did not return a client credential.");
      setIssuedCredential(result);
      setMessage("Credential issued. Copy the setup details now. The raw credential cannot be retrieved again after this panel is closed.");
    } catch (requestError) {
      setError(requestError.message || "Could not issue the client credential.");
    } finally {
      setBusy(false);
    }
  }

  async function copyIssuedSetup() {
    if (!issuedCredential?.credential) return;
    const setup = pairing.clientType === "rest"
      ? {
          baseUrl: cloudConfig.gatewayUrl,
          openapiUrl: cloudConfig.gatewayUrl + "/openapi.json",
          search: { method: "POST", path: "/v1/memories/search" },
          getMemory: { method: "GET", path: "/v1/memories/{id}" },
          headers: { Authorization: "Bearer " + issuedCredential.credential }
        }
      : pairing.clientType === "sdk"
        ? {
            baseUrl: cloudConfig.gatewayUrl,
            authentication: { type: "bearer", token: issuedCredential.credential },
            openapiUrl: cloudConfig.gatewayUrl + "/openapi.json"
          }
        : {
            transport: "streamable-http",
            endpoint: cloudConfig.gatewayUrl + "/mcp",
            headers: { Authorization: "Bearer " + issuedCredential.credential }
          };
    try {
      await navigator.clipboard.writeText(JSON.stringify(setup, null, 2));
      setMessage("Connection details copied. Paste them only into the intended client's secure connection settings.");
    } catch {
      setError("Clipboard access was blocked. Copy the setup details shown below manually.");
    }
  }

  async function copyExchangeDetails() {
    if (!pairing?.approved) return;
    const details = {
      endpoint: cloudConfig.gatewayUrl + "/v1/pairings/exchange",
      method: "POST",
      body: { id: pairing.id, pairingCode: pairing.pairingCode }
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(details, null, 2));
      setMessage("Exchange details copied. Share them only with the intended client.");
    } catch {
      setError("Clipboard access was blocked. Copy the pairing ID and code manually from this panel.");
    }
  }

  function resetPairing() {
    setPairing(null);
    setIssuedCredential(null);
    setMessage("");
    setError("");
  }

  return (
    <section className="connection-bridge-panel cloud-pairing-panel">
      <div className="connection-section-heading">
        <h2><KeyRound size={17} /> PMM Cloud Pairing</h2>
        <p>Create and approve a client pairing through the Cloud Gateway. The client exchanges the one-time code for its own credential. Enable PMM Cloud Data Sync above to make authorized workspace data available.</p>
      </div>

      <form className="cloud-pairing-form" onSubmit={createPairing}>
        <label>Client name
          <input value={clientName} onChange={(event) => setClientName(event.target.value)} maxLength={80} placeholder="e.g. My AI assistant" />
        </label>
        <label>Client type
          <select value={clientType} onChange={(event) => setClientType(event.target.value)}>
            <option value="mcp">MCP client</option>
            <option value="rest">REST client</option>
            <option value="sdk">SDK client</option>
          </select>
        </label>

        <div className="cloud-pairing-scope">
          <strong>Access scope</strong>
          <div className="connection-scope-options">
            <label><input type="radio" name="cloud-scope" checked={scopeMode === "workspace"} onChange={() => setScopeMode("workspace")} /> Entire workspace</label>
            <label><input type="radio" name="cloud-scope" checked={scopeMode === "projects"} onChange={() => setScopeMode("projects")} /> Selected Projects</label>
            <label><input type="radio" name="cloud-scope" checked={scopeMode === "folders"} onChange={() => setScopeMode("folders")} /> Selected Folders</label>
            <label><input type="radio" name="cloud-scope" checked={scopeMode === "memories"} onChange={() => setScopeMode("memories")} /> Selected Memories</label>
          </div>
          {scopeMode === "projects" && (
            <div className="connection-choice-list">
              {projects.length ? projects.map((project) => (
                <label key={project.id}>
                  <input type="checkbox" checked={selectedProjects.includes(project.id)} onChange={() => toggle(selectedProjects, project.id, setSelectedProjects)} />
                  <span><strong>{project.name}</strong></span>
                </label>
              )) : <p className="muted">No Projects available.</p>}
            </div>
          )}
          {scopeMode === "folders" && (
            <div className="connection-choice-list">
              {allFolders.length ? allFolders.map((folder) => (
                <label key={folder.id}>
                  <input type="checkbox" checked={selectedFolders.includes(folder.id)} onChange={() => toggle(selectedFolders, folder.id, setSelectedFolders)} />
                  <span><strong>{folder.name || "Untitled Folder"}</strong><small>{projects.find((project) => project.id === folder.projectId)?.name || "Project"}</small></span>
                </label>
              )) : <p className="muted">No Folders available.</p>}
            </div>
          )}
          {scopeMode === "memories" && (
            <div className="connection-choice-list">
              {memories.length ? memories.map((memory) => (
                <label key={memory.id}>
                  <input type="checkbox" checked={selectedMemories.includes(memory.id)} onChange={() => toggle(selectedMemories, memory.id, setSelectedMemories)} />
                  <span><strong>{memory.title || "Untitled Memory"}</strong></span>
                </label>
              )) : <p className="muted">No Memories available.</p>}
            </div>
          )}
        </div>

        <div className="cloud-pairing-permissions">
          <strong>Permissions</strong>
          <div className="connection-permissions">
            <label><input type="checkbox" checked={permissions.read} onChange={(event) => setPermissions((current) => ({ ...current, read: event.target.checked }))} /><span><strong>Read</strong><small>Allow permitted data to be read.</small></span></label>
            <label><input type="checkbox" checked={permissions.change} onChange={(event) => setPermissions((current) => ({ ...current, change: event.target.checked }))} /><span><strong>Change</strong><small>Request permission to modify permitted data.</small></span></label>
          </div>
        </div>

        <div className="connection-editor-actions">
          <button className="primary-button" type="submit" disabled={busy || Boolean(pairing)}>{busy ? "Creating..." : "Create pairing request"}</button>
        </div>
      </form>

      {pairing && (
        <div className="cloud-pairing-result">
          <div className="cloud-pairing-result-heading">
            <strong>{pairing.clientName}</strong>
            <span>{pairing.approved ? <><CheckCircle2 size={14} /> Approved</> : "Pending approval"}</span>
          </div>
          <p className="connection-note">Pairing expires in approximately {pairing.expiresIn} seconds. Keep this page open until you have securely transferred the exchange details.</p>
          <div className="cloud-pairing-code">
            <small>Pairing ID</small><code>{pairing.id}</code>
            <small>One-time pairing code</small><code>{pairing.pairingCode}</code>
          </div>
          {!pairing.approved ? (
            <button className="primary-button" type="button" onClick={approvePairing} disabled={busy}><ShieldCheck size={15} /> {busy ? "Approving..." : "Approve this client"}</button>
          ) : issuedCredential ? (
            <div className="cloud-pairing-issued">
              <strong>Client credential issued</strong>
              <small>Bearer credential. It is shown only in this active panel.</small>
              <code>{issuedCredential.credential}</code>
              <button className="primary-button" type="button" onClick={copyIssuedSetup}><Copy size={15} /> Copy connection setup</button>
              <p className="connection-note">{pairing.clientType === "rest" ? "REST setup includes the OpenAPI document and authorized API routes." : pairing.clientType === "sdk" ? "SDK setup provides the gateway base URL, Bearer token and OpenAPI document for an adapter." : "MCP setup uses the remote Streamable HTTP endpoint and Bearer authentication."} Closing this panel clears the credential from the screen. If you lose it, revoke it and create a new pairing.</p>
            </div>
          ) : (
            <>
              <button className="primary-button" type="button" onClick={issueCredentialHere} disabled={busy}><KeyRound size={15} /> {busy ? "Issuing..." : "Issue credential & prepare setup"}</button>
              <button className="secondary-button" type="button" onClick={copyExchangeDetails}><Copy size={15} /> Let the client exchange the code instead</button>
            </>
          )}
          <button className="secondary-button" type="button" onClick={resetPairing}>Close pairing details</button>
          <p className="connection-note">{issuedCredential ? "The credential is held only in this page session and is not saved to Local Storage. Closing the pairing details clears it from the interface." : "Either let the client POST the copied ID and code to the exchange endpoint, or issue the credential here and copy the prepared setup. The returned Bearer credential is shown only once."} Never paste credentials into public chats or commit them to source control.</p>
        </div>
      )}

      {error && <p className="connection-form-error" role="alert">{error}</p>}
      {message && <p className="connection-note" role="status">{message}</p>}
      <p className="connection-note"><ShieldCheck size={15} /> Pairing metadata is stored in Cloudflare D1. The pairing code is shown only in this browser response; PMM stores its hash in D1. Raw credentials are not saved to Local Storage or D1. If issued here, a credential remains in page memory only until the pairing panel is closed.</p>
    </section>
  );
}

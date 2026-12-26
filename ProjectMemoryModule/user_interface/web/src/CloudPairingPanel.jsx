import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Copy, KeyRound, ShieldCheck } from "lucide-react";
import { cloudConfig } from "./cloud/cloudConfig";
import { cloudFetch } from "./cloud/supabaseClient";

export default function CloudPairingPanel({ projects = [], memories = [] }) {
  const [clientName, setClientName] = useState("");
  const [clientType, setClientType] = useState("mcp");
  const [scopeMode, setScopeMode] = useState("workspace");
  const [selectedProjects, setSelectedProjects] = useState([]);
  const [selectedMemories, setSelectedMemories] = useState([]);
  const [permissions, setPermissions] = useState({ read: true, change: false });
  const [pairing, setPairing] = useState(null);
  const [pairingHistory, setPairingHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    if (!cloudConfig.isConfigured) return undefined;
    cloudFetch("/v1/pairings")
      .then((result) => {
        if (!active) return;
        const items = Array.isArray(result.pairings) ? result.pairings : [];
        const now = Math.floor(Date.now() / 1000);
        setPairingHistory(items.map((item) => {
          const expired = item.status !== "consumed" && Number(item.expiresAt) <= now;
          const effectiveStatus = expired ? "expired" : item.status;
          return {
            ...item,
            createdAt: Number(item.createdAt) * 1000,
            effectiveStatus,
            approved: ["approved", "consumed"].includes(effectiveStatus)
          };
        }));
      })
      .catch((loadError) => { if (active) setError(loadError.message || "Could not load pairing history."); });
    return () => { active = false; };
  }, []);

  const scope = useMemo(() => {
    if (scopeMode === "workspace") return ["workspace:*"];
    if (scopeMode === "projects") return selectedProjects.map((id) => "project:" + id);
    return selectedMemories.map((id) => "memory:" + id);
  }, [scopeMode, selectedProjects, selectedMemories]);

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
      setError("Choose at least one Project or Memory.");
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
      setPairingHistory((current) => [createdPairing, ...current.filter((item) => item.id !== createdPairing.id)]);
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
      setPairingHistory((current) => current.map((item) => item.id === pairing.id ? { ...item, approved: true, status: "approved", effectiveStatus: "approved" } : item));
      setMessage("Pairing approved. The client can now exchange this one-time code for its credential.");
    } catch (requestError) {
      setError(requestError.message || "Could not approve pairing.");
    } finally {
      setBusy(false);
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
    setMessage("");
    setError("");
  }

  return (
    <section className="connection-bridge-panel cloud-pairing-panel">
      <div className="connection-section-heading">
        <h2><KeyRound size={17} /> PMM Cloud Pairing</h2>
        <p>Create and approve a client pairing through the Cloud Gateway. This does not upload workspace data or activate MCP routing yet.</p>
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
          ) : (
            <button className="secondary-button" type="button" onClick={copyExchangeDetails}><Copy size={15} /> Copy client exchange details</button>
          )}
          <button className="secondary-button" type="button" onClick={resetPairing}>Close pairing details</button>
          <p className="connection-note">The client must POST the copied ID and code to the exchange endpoint. The returned Bearer credential is shown only once. Never paste it into public chats or commit it to source control.</p>
        </div>
      )}

      {pairingHistory.length > 0 && (
        <div className="cloud-pairing-history">
          <div className="connection-section-heading">
            <h3>Recent pairings</h3>
            <p>Pairing history for this account. Pairing codes are never stored or recoverable after closing details.</p>
          </div>
          <div className="credential-list">
            {pairingHistory.map((item) => (
              <article className="credential-card" key={item.id}>
                <div className="credential-card-main">
                  <div className="credential-card-title">
                    <strong>{item.clientName}</strong>
                    <span className={"credential-status " + (item.approved ? "credential-status-active" : "credential-status-pending")}>
                      {item.effectiveStatus === "consumed" ? "Credential issued" : item.effectiveStatus === "expired" ? "Expired" : item.effectiveStatus === "approved" ? "Approved" : "Pending"}
                    </span>
                  </div>
                  <span className="credential-card-type">{String(item.clientType || "unknown").toUpperCase()} client</span>
                  <div className="credential-metadata">
                    <span><b>Created</b> {new Date(item.createdAt).toLocaleString()}</span>
                    <span><b>Pairing ID</b> {item.id}</span>
                  </div>
                </div>
                {pairing?.id === item.id ? (
                  <span className="connection-note">Details open</span>
                ) : (
                  <span className="connection-note">Details closed</span>
                )}
              </article>
            ))}
          </div>
        </div>
      )}

      {error && <p className="connection-form-error" role="alert">{error}</p>}
      {message && <p className="connection-note" role="status">{message}</p>}
      <p className="connection-note"><ShieldCheck size={15} /> Pairing metadata is stored in Cloudflare D1. The pairing code is shown only in this browser response; PMM stores its hash in D1.</p>
    </section>
  );
}

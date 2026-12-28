import { useCallback, useEffect, useState } from "react";
import { KeyRound, RefreshCw, ShieldCheck, ShieldOff } from "lucide-react";
import { cloudConfig } from "../../../connection/web/cloud/cloudConfig";
import { cloudFetch } from "../../../connection/web/cloud/supabaseClient";

function formatDate(value) {
  if (!value) return "Never";
  const date = new Date(Number(value) * 1000);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

function getDisplayStatus(credential) {
  const status = String(credential.status || "unknown").trim().toLowerCase();
  if (status === "active" && Number(credential.expiresAt) <= Math.floor(Date.now() / 1000)) return "expired";
  return status;
}

function isVisibleCredential(credential) {
  return getDisplayStatus(credential) !== "revoked";
}

export default function CredentialManagementPanel() {
  const [credentials, setCredentials] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmCredential, setConfirmCredential] = useState(null);

  const loadCredentials = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (!cloudConfig.isConfigured) throw new Error("Configure PMM Cloud and sign in first.");
      const result = await cloudFetch("/v1/credentials");
      setCredentials(Array.isArray(result.credentials) ? result.credentials : []);
    } catch (requestError) {
      setError(requestError.message || "Could not load cloud credentials.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadCredentials);
  }, [loadCredentials]);

  const visibleCredentials = credentials.filter(isVisibleCredential);
  const activeCount = visibleCredentials.filter((item) => getDisplayStatus(item) === "active").length;
  const expiredCount = visibleCredentials.filter((item) => getDisplayStatus(item) === "expired").length;

  async function revoke(credential) {
    if (getDisplayStatus(credential) !== "active") return;
    setConfirmCredential(credential);
  }

  async function confirmRevoke() {
    if (!confirmCredential) return;
    const credential = confirmCredential;
    setConfirmCredential(null);
    setBusyId(credential.id);
    setError("");
    setMessage("");
    try {
      await cloudFetch("/v1/credentials/revoke", {
        method: "POST",
        body: JSON.stringify({ credentialId: credential.id })
      });
      setCredentials((current) => current.filter((item) => item.id !== credential.id));
      setMessage("Credential revoked. The client can no longer use it.");
    } catch (requestError) {
      setError(requestError.message || "Could not revoke this credential.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="connection-bridge-panel credential-management-panel">
      <div className="connection-section-heading credential-management-heading">
        <div>
          <h2><KeyRound size={17} /> Cloud credentials</h2>
          <p>Review credentials issued to your clients and revoke access when it is no longer needed.</p>
        </div>
        <button type="button" className="secondary-button" onClick={loadCredentials} disabled={loading || Boolean(busyId)}>
          <RefreshCw size={14} /> {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && <p className="connection-form-error" role="alert">{error}</p>}
      {message && <p className="connection-note" role="status">{message}</p>}

      {!loading && visibleCredentials.length > 0 && (
        <div className="credential-lifecycle-summary" aria-label="Credential status summary">
          <div><strong>{visibleCredentials.length}</strong><span>Total issued</span></div>
          <div><strong>{activeCount}</strong><span>Active</span></div>
          <div><strong>{expiredCount}</strong><span>Expired</span></div>
        </div>
      )}

      {loading ? (
        <div className="connection-empty">Loading cloud credentials...</div>
      ) : visibleCredentials.length === 0 ? (
        <div className="connection-empty">
          <KeyRound size={25} />
          <strong>No credentials to show</strong>
          <span>Approved clients will appear here after they exchange a pairing code. Revoked credentials are hidden.</span>
        </div>
      ) : (
        <div className="credential-list">
          {visibleCredentials.map((credential) => {
            const status = getDisplayStatus(credential);
            const active = status === "active";
            return (
              <article className="credential-card" key={credential.id}>
                <div className="credential-card-main">
                  <div className="credential-card-title">
                    <strong>{credential.clientName || "Unnamed client"}</strong>
                    <span className={"credential-status credential-status-" + status}>{status}</span>
                  </div>
                  <span className="credential-card-type">{String(credential.clientType || "unknown").toUpperCase()} client</span>
                  <div className="credential-metadata">
                    <span><b>Scope</b> {(credential.scope || []).join(", ") || "None"}</span>
                    <span><b>Permissions</b> {(credential.permissions || []).join(", ") || "None"}</span>
                    <span><b>Expires</b> {formatDate(credential.expiresAt)}</span>
                    <span><b>Last used</b> {credential.lastUsedAt ? formatDate(credential.lastUsedAt) : "Never used"}</span>
                    <span><b>Created</b> {formatDate(credential.createdAt)}</span>
                    {credential.revokedAt ? <span><b>Revoked</b> {formatDate(credential.revokedAt)}</span> : null}
                  </div>
                </div>
                <button
                  type="button"
                  className="credential-revoke-button"
                  onClick={() => revoke(credential)}
                  disabled={!active || Boolean(busyId)}
                  title={active ? "Revoke this credential" : "Credential is not active"}
                >
                  {busyId === credential.id ? <RefreshCw size={14} /> : active ? <ShieldOff size={14} /> : <ShieldCheck size={14} />}
                  {busyId === credential.id ? "Revoking..." : active ? "Revoke" : "Unavailable"}
                </button>
              </article>
            );
          })}
        </div>
      )}
      <p className="connection-note"><ShieldCheck size={15} /> Raw credentials and credential hashes are never displayed in this list.</p>
      {confirmCredential && (
        <div className="credential-confirm-backdrop" role="presentation">
          <div className="credential-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="credential-confirm-title">
            <h3 id="credential-confirm-title">Revoke credential?</h3>
            <p>Revoke access for <strong>{confirmCredential.clientName || "this client"}</strong>? This client will no longer be able to authenticate with this credential.</p>
            <div className="credential-confirm-actions">
              <button type="button" className="secondary-button" onClick={() => setConfirmCredential(null)}>No</button>
              <button type="button" className="credential-confirm-yes" onClick={confirmRevoke}>Yes, revoke</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

# PMM Cloud Gateway

Cloud-hosted connection layer for PMM. It exposes the same read-only Memory capabilities through MCP and REST/OpenAPI so clients are not restricted to a built-in AI catalog.

## Architecture

- **MCP:** `POST /mcp`, with `tools/list` and `tools/call`.
- **REST:** `POST /v1/memories/search` and `GET /v1/memories/{id}`.
- **OpenAPI:** `GET /openapi.json` for generic REST clients and adapters.
- **Pairing:** a short-lived, single-use approval flow issues a separate Bearer credential for each client.
- **Data plane:** the owner explicitly enables Cloud Sync and chooses the Projects / Memories that may be uploaded. The Worker stores a scoped snapshot in D1.
- **Authorization:** each request intersects the owner's Cloud Sync scope with that individual credential's scope and permissions.

The built-in client catalog is only setup guidance. It is not an allowlist of supported AI products.

## Current capabilities

- Supabase JWT verification for PMM Web control-plane requests.
- Pairing creation, owner approval, one-time exchange, credential listing and revocation.
- SHA-256 hashes only for pairing codes and Bearer credentials. Raw credentials are returned only at issuance.
- Explicit Cloud Sync consent and scope selection.
- Workspace snapshot upload with a 512 KiB payload ceiling and record-count limits.
- MCP `initialize`, `ping`, `tools/list`, and `tools/call`.
- Read-only MCP tools:
  - `search_memories`
  - `get_memory`
- Read-only REST endpoints with the same authorization rules.
- OpenAPI 3.1 document for generic REST integrations.
- Automatic browser-side sync after Project / Memory repository writes, once Cloud Sync has been enabled.

## Important limits

- Cloud Sync is **off by default**. No workspace data is uploaded until the owner enables it and confirms the selected scope in PMM Web.
- The first implementation stores one JSON snapshot per user in D1. It is bounded in size and is not yet an incremental event-based sync engine.
- Automatic sync runs when PMM starts with Cloud Sync enabled and after Project / Memory repository writes, using a short debounce. If the browser is offline, use **Sync now** after reconnecting. This first snapshot design is a remote-AI replica, not a multi-device merge engine; use one authoritative PMM browser workspace per account until conflict-aware multi-device sync is implemented.
- AI-side writes are not implemented. The `change` permission is stored for future write-capable tools but does not currently grant write operations.
- Cloud snapshot data is stored in D1. Do not treat this as end-to-end encrypted storage.
- A client must support MCP over HTTP with Bearer authentication, or use REST/OpenAPI through an adapter. An AI product that cannot call remote tools or HTTP APIs cannot connect directly.
- The local MCP Bridge remains an optional alternative for local-only MCP clients.

## Cloud Sync control plane

### Read current preference

`GET /v1/sync/preferences`

Requires a Supabase user access token. Cloud Sync is initially disabled.

### Enable / disable

`POST /v1/sync/preferences`

Enable request:

```json
{
  "enabled": true,
  "scope": {
    "version": 1,
    "mode": "selected",
    "projects": ["project-id"],
    "memories": ["memory-id"]
  },
  "consentVersion": "pmm-cloud-sync-v1"
}
```

Use `mode: "all"` with empty `projects` and `memories` to allow the entire workspace. Disable with `{"enabled":false,"scope":null,"consentVersion":null}`. Disabling also deletes the stored Cloud snapshot.

### Upload a snapshot

`POST /v1/sync/snapshot`

Requires the owner's Supabase user access token and enabled Cloud Sync. Body:

```json
{
  "workspace": {
    "projects": [],
    "folders": [],
    "memories": []
  }
}
```

The Worker independently filters the submitted records against the saved owner scope. The browser also filters before upload to minimize data transfer.

## Client pairing

1. In PMM Web, open Connections and create a pairing request with a client name, type, access scope and permissions.
2. Approve the pairing as the workspace owner.
3. Transfer the one-time exchange details only to the intended client.
4. The client sends `POST /v1/pairings/exchange` with the pairing ID and code.
5. The client receives a Bearer credential once. Store it securely in the client's credential manager.

Pairing API:

- `POST /v1/pairings` — create a pending pairing; requires Supabase JWT.
- `POST /v1/pairings/approve` — owner approval; requires Supabase JWT.
- `POST /v1/pairings/exchange` — one-time exchange; returns a client-specific credential.
- `GET /v1/pairings` — list pairing metadata; requires Supabase JWT.
- `GET /v1/credentials` — list credential metadata; requires Supabase JWT.
- `POST /v1/credentials/revoke` — revoke one credential owned by the user; requires Supabase JWT.

## MCP client configuration

- Endpoint: `https://<gateway-host>/mcp`
- Authentication: `Authorization: Bearer <client-credential>`
- Tools: `search_memories`, `get_memory`

A credential with no `read` permission receives no tools. Revocation and expiry are checked on every request.

## REST / OpenAPI

- OpenAPI document: `https://<gateway-host>/openapi.json`
- Search: `POST /v1/memories/search` with `{"query":"...","limit":5}`
- Retrieve: `GET /v1/memories/{id}`

Both endpoints require the same client Bearer credential used by MCP and enforce the same owner consent, scope and Read permission.

## Deployment

From this directory:

```bash
npm install
npm run db:migrate:remote
npm run deploy
```

The D1 migrations are applied in order. Configure `SUPABASE_URL` as a Worker secret and `WEB_ORIGINS` as a comma-separated exact HTTPS origin allowlist. Never put Supabase service-role keys or client Bearer credentials in browser build variables or source control.

The health endpoint reports implemented capability status. It does not mean a particular user's Cloud Sync is enabled or that a snapshot exists.

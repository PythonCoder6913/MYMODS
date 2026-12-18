# PMM Local MCP Bridge

An optional local Node.js bridge for MCP clients that can connect to a service running on the same computer.

## Requirements
- Node.js 20 or newer
- PMM web app served over HTTPS
- An MCP client supporting Streamable HTTP and custom bearer-token headers

## Start
From this directory, run:
```bash
npm start
```
The bridge binds to `127.0.0.1` only and prints a one-time sync token. Keep it private. The synchronized workspace is stored in the ignored `data/workspace.json` file.

Optional environment variables:
- `PMM_BRIDGE_PORT`: local port, default `8787`.
- `PMM_ALLOWED_ORIGIN`: browser origin allowed to sync, default `https://pythoncoder6913.github.io`.
- `PMM_SYNC_TOKEN`: set a fixed sync token instead of generating one at startup.

## Sync API
Send `POST http://127.0.0.1:8787/sync` with `Authorization: Bearer <sync-token>` and JSON:
```json
{
  "workspace": { "projects": [], "folders": [], "memories": [] },
  "connections": [
    {
      "id": "saved-connection-id",
      "name": "My AI connection",
      "scopeMode": "projects",
      "projectIds": ["project-id"],
      "memoryIds": [],
      "topK": 5,
      "permissions": { "read": true }
    }
  ]
}
```
A successful sync returns a unique bearer token for each eligible connection. Configure the MCP client with URL `http://127.0.0.1:8787/mcp/<connectionId>` and header `Authorization: Bearer <connection-token>`. Every sync rotates the tokens and revokes previous ones.

## Current limits
- Implements MCP JSON-RPC over Streamable HTTP with `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`.
- Exposes read-only `search_memories` and `get_memory` tools.
- Enforces a separate bearer token and saved scope for each connection.
- The bridge stores a local workspace snapshot. Browser-to-bridge sync UI has not been implemented yet.
- AI-side writes are not supported yet, so this bridge cannot change the browser PMM database.
- This endpoint is reachable only by software on the same computer. Cloud-hosted AI services cannot reach `127.0.0.1`.
- Do not expose it directly to the public internet. It has no TLS termination or remote deployment hardening.
- The sync token can replace the bridge snapshot and issue client tokens. Never share it with an AI client.

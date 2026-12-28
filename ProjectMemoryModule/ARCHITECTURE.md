# PMM Architecture

## Responsibility boundaries

The PMM source tree has exactly three primary responsibility folders:

    ProjectMemoryModule/
    |-- storage/       persistence, data models, versioning, recovery
    |-- connection/    external clients, MCP, REST, cloud connectivity
    |-- appearance/    web, desktop, extension and other user interfaces
    |-- tests/         cross-module automated tests
    |-- README.md
    |-- ARCHITECTURE.md
    `-- pyproject.toml

Files that do not implement one of the three runtime responsibilities, such as shared tests, documentation, and common project configuration, remain at the module root. .gitkeep files preserve intentional empty extension points for future PMM capabilities.

### storage/

Owns memory data models, persistence contracts and implementations, version-history storage, transaction logs, and recovery coordination. Storage providers may be local, cloud-backed, or custom. Runtime user data stays outside the source tree in a separately configured storage root.

### connection/

Owns protocol and integration boundaries for external applications and AI clients. cloud-gateway/ provides the hosted connection path; mcp-bridge/ remains a local/developer integration tool. Connection code must delegate data access to storage interfaces rather than own memory persistence.

### appearance/

Owns presentation: web pages, components, styling, static assets, and future desktop or browser-extension interfaces. UI code should call storage and connection services through explicit module interfaces, not duplicate their responsibilities.

## Architectural principles

- **Separation of concerns:** persistence, external connectivity, and presentation remain independent.
- **Provider independence:** changing a storage provider should not require rewriting connection protocols or UI.
- **Explicit operations:** PMM performs operations requested by an authorized user or application.
- **Data integrity:** writes, migrations, recovery, and versioning must protect against corruption and accidental overwrite.
- **Extensibility:** new providers, integrations, and interfaces should fit within the corresponding responsibility folder.

## Data flow

1. A user-facing interface or authorized external client issues a request.
2. The connection boundary authenticates the client and validates permission and scope when the request comes from an external integration.
3. The request is passed to storage interfaces.
4. Storage performs the operation and maintains integrity/version history as configured.
5. The result is returned to the requesting interface or client.

## Storage provider migration

Changing providers is a migration, not an ongoing synchronization process. Validate the destination, copy relevant data and version history, verify integrity, and switch only after successful verification. Preserve the original data if migration fails. Never delete the previous provider's data before a successful switch.

## Production connectivity: Cloud Gateway

The Local MCP Bridge is a local/developer integration tool, not the production onboarding path. Ordinary users should not need a terminal, Codespaces, one-time sync keys, or manual bearer-token distribution.

Hosted AI services cannot read browser IndexedDB or a device's localhost endpoint. Remote MCP access therefore requires an explicitly authorized data source reachable by the Cloud Gateway:

- **Local-only:** data remains on the device; integrations require a compatible local client/relay.
- **Cloud-backed:** PMM uses a cloud provider as its active storage provider.
- **Encrypted cloud replica:** the user explicitly enables a synchronized cloud copy for remote integrations. This is a separate transfer and retention decision, never an implicit side effect of connecting an AI client.

Never silently upload local memories merely because a user presses Connect.

### Security requirements

- Authenticate users before connection management.
- Bind pairing sessions to user, connection, requested scope, and expiry.
- Use short-lived, single-use, cryptographically random pairing secrets.
- Store credential hashes rather than reusable plaintext credentials whenever feasible.
- Issue separate credentials per client connection.
- Enforce permission and project/memory scope on every request.
- Support immediate revocation and rotation; rate-limit pairing and authentication.
- Never place secrets in URLs, logs, analytics, or client-visible errors.
- Require HTTPS for hosted endpoints and keep local and cloud credentials separate.

The Cloud Gateway must not be described as production-ready until identity, key management, data source authorization, retention, data residency, export, and deletion requirements are implemented and reviewed.

## Source Package Layout

The source tree has exactly three responsibility-based packages. Together, they contain the responsibilities previously described as PMM Core:

- `storage_data/`: memory models, version models, and version-history persistence.
- `storage_operations/`: provider contracts and implementations, CRUD/recovery behavior, and versioning logic.
- `settings_connection_and_more/`: integration and coordination components, with room for future settings and AI connection adapters (SDK, MCP, API).

Runtime memory data stays outside the source tree in the configured storage root.

---

# PMM Architecture

## 1. Architectural Overview

Project Memory Module (PMM) follows a modular, layered architecture.

Its primary objective is to separate memory management logic from user interfaces, external integrations, and storage implementations.

### High-level structure

```text
                 External Applications
                    AI / User Apps
                          |
                  Integration Layer
                   SDK / MCP / API
                          |
                       PMM API
                          |
                       PMM Core
                          |
              Storage Provider Interface
                          |
          +---------------+---------------+
          |               |               |
     Local Storage   Cloud Storage   Custom Storage
```

Desktop and Web interfaces communicate with PMM through defined interfaces rather than directly modifying Core internals.

## 2. Core Components

### 2.1. PMM Core

The central component responsible for memory operations.

Responsibilities:
- Create, read, update, and delete memory entries.
- Manage memory metadata.
- Manage version history.
- Maintain relationships between entries.
- Enforce memory scope boundaries.
- Coordinate storage operations.

The Core must not make autonomous decisions about memory relevance or importance.

### 2.2. PMM API

Provides a standardized interface for external components.

Potential operations:
- `create_memory`
- `read_memory`
- `update_memory`
- `delete_memory`
- `list_memories`
- `get_versions`
- `restore_version`

The API must validate requests and enforce permissions before executing operations.

### 2.3. Storage Provider Interface

Defines a common contract for storage implementations.

Each provider must implement the operations required by PMM Core.

The Core should not depend on provider-specific implementation details.

### 2.4. Integration Layer

Connects PMM to external AI applications.

Potential integration methods:
- REST API
- Model Context Protocol (MCP)
- Software Development Kit (SDK)

Integrations must only perform operations permitted by the application's granted permissions.

### 2.5. User Interfaces

PMM will provide two primary interfaces:

- Desktop application for Windows.
- Web application accessible through a browser.

Both interfaces should use the same underlying PMM functionality.

## 3. Architectural Principles

### Modularity

Each component should have clearly defined responsibilities and interfaces.

### Separation of Concerns

Storage, memory logic, integrations, and presentation must remain independent.

### Provider Independence

Changing storage providers should not require rewriting PMM Core.

### Explicit Operations

PMM only performs operations explicitly requested by an authorized user or application.

### Data Integrity

Operations must protect stored data against corruption, incomplete migration, and accidental overwrites.

### Extensibility

New storage providers, interfaces, and integrations should be addable without redesigning the entire system.

## 4. Data Flow

A typical memory creation request follows this sequence:

1. An authorized application sends a creation request.
2. PMM API validates the request.
3. Permissions and project scope are checked.
4. PMM Core processes the operation.
5. The Storage Provider Interface routes the operation to the selected provider.
6. The provider stores the data.
7. PMM returns the operation result.

Reading, updating, deleting, and version operations follow their respective workflows.

## 5. Storage Provider Migration

Changing a provider must be treated as a migration, not an ongoing synchronization process.

The migration process must:

1. Validate the destination provider.
2. Copy relevant data and version history.
3. Verify integrity.
4. Switch providers only after successful verification.
5. Preserve the original data if migration fails.
6. Ask the user whether to retain a backup at the previous provider.

The previous provider's data must never be deleted before a successful migration and provider switch.

## 6. Unresolved Technical Decisions

The following decisions require further design:

- Programming language for PMM Core.
- API transport and protocol details.
- Internal module boundaries.
- Storage provider interface specification.
- JSON metadata schema.
- Markdown entry format

---

## 7. Production Connectivity: PMM Cloud Gateway

The Local MCP Bridge is a development and local-client integration tool. It is not the production onboarding path and must never require ordinary users to open a terminal, run Codespaces, copy a one-time sync key, or manually distribute bearer tokens.

### 7.1. Target architecture

```text
PMM Web / Desktop
       |
       | authenticated user session
       v
PMM Cloud API
  - user authentication
  - device / client pairing
  - connection lifecycle
  - credential issuance and revocation
       |
       v
PMM Cloud Gateway
  - MCP / REST protocol endpoints
  - per-connection authorization
  - project and memory scope enforcement
       |
       v
User-authorized PMM data source
  - cloud-backed PMM storage, or
  - explicitly enabled encrypted cloud replica
```

The Local MCP Bridge remains a separate developer/local mode. It must be labelled as such in the UI and documentation.

### 7.2. Zero-manual-credential onboarding

1. The user signs in to PMM.
2. The user selects an AI client or integration and presses Connect.
3. PMM creates a short-lived pairing session bound to the authenticated user, selected connection, requested permissions, and memory scope.
4. The user completes the client authorization flow where supported.
5. The backend exchanges the pairing proof for a connection-specific credential.
6. PMM stores only a hash of revocable server-side credentials where feasible. Raw credentials are delivered only through the authorized client handoff and are never displayed as setup instructions.
7. Revocation, expiration, permission changes, and scope changes invalidate the relevant credential.

One-time pairing codes are machine-generated, short-lived, single-use, and exchanged automatically. They are not secrets users need to retrieve from a terminal.

### 7.3. Data availability requirement

A hosted AI service cannot read a user's browser IndexedDB or a device's `127.0.0.1` endpoint. Therefore, hosted MCP access requires an explicitly authorized data source reachable by the Cloud Gateway.

Supported product modes should be kept distinct:

- **Local-only:** data remains on the user's device; integrations require a compatible local client/relay while the device is available.
- **Cloud-backed:** PMM uses a cloud storage provider as the active storage provider.
- **Encrypted cloud replica:** the user explicitly enables a synchronized cloud copy for remote integrations. This is a separate data-transfer and retention decision, not an implicit side effect of connecting an AI client.

Do not silently upload local memories merely because a user presses Connect.

### 7.4. Security requirements

- Authenticate users before creating or managing connections.
- Bind pairing sessions to a user, connection, requested scope, and expiry.
- Use cryptographically random, short-lived, single-use pairing secrets.
- Store credential hashes rather than reusable plaintext credentials whenever possible.
- Issue separate credentials per client connection.
- Enforce Read / Change permissions and project or memory scope on every request.
- Support immediate revocation and credential rotation.
- Rate-limit pairing and authentication endpoints.
- Never put sync secrets, access tokens, or pairing secrets in URLs, logs, analytics, or client-visible error messages.
- Require HTTPS for all hosted endpoints.
- Keep local Bridge credentials and Cloud Gateway credentials separate.

### 7.5. Implementation sequence

1. Define authentication and account/session contracts.
2. Define pairing-session and connection-credential data models.
3. Implement Cloud API pairing, credential issuance, and revocation.
4. Implement hosted MCP Gateway with the existing PMM tool contracts.
5. Connect the Gateway to an explicitly selected cloud-backed or encrypted-replica data source.
6. Replace the ordinary-user Local MCP Bridge setup panel with a guided Connect flow.
7. Keep Local Bridge available under developer/local integration settings.

### 7.6. Decisions that must precede production deployment

- Identity provider and account model.
- Cloud hosting and database provider.
- Whether cloud-backed storage or encrypted replica is the first supported remote data mode.
- Key management and encryption-at-rest design.
- Data residency, retention, export, and deletion behavior.

Until these decisions and security controls are implemented, the Cloud Gateway must not be presented as production-ready.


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
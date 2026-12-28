# Project Memory Module (PMM)

Project Memory Module (PMM) is a modular memory storage system for AI applications. It provides structured memory storage and management while leaving decisions about memory content and relevance to the user or integrating application.

## Repository structure

PMM source code is organized by three responsibility boundaries:

- **storage/**: memory models, local and cloud data providers, persistence, version history, transactions, and recovery.
- **connection/**: integrations and protocols used by AI clients and external services, including the Cloud Gateway and Local MCP Bridge.
- **appearance/**: user-facing interfaces and presentation assets, beginning with the web application.

Shared tests, documentation, and repository-wide configuration stay at the ProjectMemoryModule root because they are not runtime responsibilities of any one module. Empty directories containing .gitkeep are intentional extension points.

Runtime memory data remains in the storage root configured by the application. It must not be placed inside these source folders.

## Core philosophy

PMM is a storage system, not an autonomous memory agent. It stores, reads, creates, updates, deletes, versions, and maintains optional relationships between entries. It must not autonomously interpret, classify, rank, summarize, or determine the importance of stored information. The user or integrating application controls memory decisions.

## Memory scopes

- **Global Memory** is shared across authorized applications.
- **Project Memory** is isolated to a specific project with a stable, unique Project ID. A project's editable name does not determine its identity.

Applications may also maintain application-specific memory in their own storage.

## Data format

PMM uses JSON for metadata, indexes, and structured records, and Markdown for human-readable memory content where applicable.

## Development

- Python storage tests: python -m unittest discover -s tests -v
- Web application: cd appearance/web, then npm ci, npm run build, and npm run lint.
- Cloud Gateway: cd connection/cloud-gateway.
- Local MCP Bridge: cd connection/mcp-bridge.

See ARCHITECTURE.md for module boundaries, data flow, and security constraints.

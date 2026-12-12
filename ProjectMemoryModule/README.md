## Source Package Layout

PMM source code is grouped into three top-level packages:

- `storage_data/`: memory and version data models, plus version-history persistence.
- `storage_operations/`: storage provider contracts and implementations, recovery, and versioning operations.
- `settings_connection_and_more/`: integration and coordination components. Future settings and AI connection adapters (such as SDK, MCP, and API interfaces) belong here.

Actual memory files remain in the runtime storage root configured by the application. They are not stored inside these source-code packages. These three packages are the complete source-code layout; there is no separate `pmm_core` package.

---

# Project Memory Module (PMM)

**Project Memory Module** is a modular, reusable storage system designed for AI applications.

PMM provides structured memory storage and management while leaving all decisions about memory content and relevance to the user or integrating AI application.

## 1. Core Philosophy

PMM is a storage system, not an autonomous memory agent.

Its responsibilities are limited to:
- Storing data.
- Reading data.
- Creating, updating, and deleting entries.
- Managing version history.
- Maintaining optional relationships between entries.
- Managing storage providers.

PMM must not autonomously interpret, classify, rank, summarize, or determine the importance of stored information.

The user or integrating application controls all memory decisions.

## 2. Memory Scopes

PMM supports two primary memory scopes:

- **Global Memory:** Shared across authorized applications.
- **Project Memory:** Isolated memory belonging to a specific project.

Applications may also maintain application-specific memory in their own storage.

Each project has a stable, unique Project ID. Its name is editable metadata and does not determine its identity.

## 3. Data Format

PMM uses a hybrid JSON and Markdown structure:

- **JSON:** Metadata, indexes, settings, and structured
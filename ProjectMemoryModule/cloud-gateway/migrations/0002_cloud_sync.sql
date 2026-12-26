-- PMM Cloud Sync: ownership, device cursors, and immutable encrypted batch metadata.
-- Actual workspace payloads belong in private object storage, never in D1 rows.
-- This migration does not enable sync or upload any local data.

CREATE TABLE IF NOT EXISTS cloud_workspaces (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    sync_status TEXT NOT NULL DEFAULT 'disabled'
        CHECK (sync_status IN ('disabled', 'enabled', 'paused')),
    current_global_version INTEGER NOT NULL DEFAULT 0
        CHECK (current_global_version >= 0),
    latest_snapshot_key TEXT,
    latest_snapshot_sha256 TEXT,
    encryption_scheme TEXT,
    encryption_key_version INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK (
        (latest_snapshot_key IS NULL AND latest_snapshot_sha256 IS NULL)
        OR
        (latest_snapshot_key IS NOT NULL AND latest_snapshot_sha256 IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_cloud_workspaces_status_updated
    ON cloud_workspaces(sync_status, updated_at DESC);

CREATE TABLE IF NOT EXISTS cloud_sync_devices (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    last_acked_global_version INTEGER NOT NULL DEFAULT 0
        CHECK (last_acked_global_version >= 0),
    last_seen_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (workspace_id, device_id),
    FOREIGN KEY (workspace_id) REFERENCES cloud_workspaces(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cloud_sync_devices_user
    ON cloud_sync_devices(user_id, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS cloud_sync_batches (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    from_global_version INTEGER NOT NULL
        CHECK (from_global_version >= 0),
    to_global_version INTEGER NOT NULL
        CHECK (to_global_version > from_global_version),
    payload_object_key TEXT NOT NULL UNIQUE,
    payload_sha256 TEXT NOT NULL,
    payload_format_version INTEGER NOT NULL DEFAULT 1
        CHECK (payload_format_version >= 1),
    encryption_key_version INTEGER NOT NULL
        CHECK (encryption_key_version >= 1),
    idempotency_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'committed'
        CHECK (status IN ('staged', 'committed', 'rejected')),
    created_at INTEGER NOT NULL,
    committed_at INTEGER,
    UNIQUE (user_id, idempotency_key),
    FOREIGN KEY (workspace_id) REFERENCES cloud_workspaces(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cloud_sync_batches_workspace_version
    ON cloud_sync_batches(workspace_id, to_global_version DESC);

CREATE INDEX IF NOT EXISTS idx_cloud_sync_batches_device
    ON cloud_sync_batches(workspace_id, device_id, to_global_version DESC);

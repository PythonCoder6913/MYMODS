-- PMM Cloud Gateway: local-first workspace sync control plane.
-- This migration stores sync consent, device identity, cursors and batch metadata only.
-- Workspace content is NOT uploaded or stored by this migration.

CREATE TABLE IF NOT EXISTS workspace_sync_preferences (
	user_id TEXT PRIMARY KEY,
	enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
	scope_json TEXT NOT NULL DEFAULT '[]',
	consent_version TEXT,
	enabled_at INTEGER,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_sync_devices (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	device_name TEXT NOT NULL,
	client_type TEXT NOT NULL DEFAULT 'web'
		CHECK (client_type IN ('web', 'desktop', 'mobile')),
	status TEXT NOT NULL DEFAULT 'active'
		CHECK (status IN ('active', 'revoked')),
	created_at INTEGER NOT NULL,
	last_seen_at INTEGER,
	revoked_at INTEGER,
	UNIQUE (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_sync_devices_user_status
	ON workspace_sync_devices(user_id, status, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS workspace_sync_cursors (
	user_id TEXT NOT NULL,
	device_id TEXT NOT NULL,
	uploaded_global_version INTEGER NOT NULL DEFAULT 0
		CHECK (uploaded_global_version >= 0),
	downloaded_global_version INTEGER NOT NULL DEFAULT 0
		CHECK (downloaded_global_version >= 0),
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, device_id),
	FOREIGN KEY (user_id, device_id)
		REFERENCES workspace_sync_devices(user_id, id)
		ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS workspace_sync_batches (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	device_id TEXT NOT NULL,
	direction TEXT NOT NULL CHECK (direction IN ('upload', 'download')),
	idempotency_key TEXT NOT NULL,
	from_global_version INTEGER NOT NULL CHECK (from_global_version >= 0),
	to_global_version INTEGER NOT NULL CHECK (to_global_version >= from_global_version),
	event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
	status TEXT NOT NULL DEFAULT 'started'
		CHECK (status IN ('started', 'completed', 'failed')),
	error_code TEXT,
	created_at INTEGER NOT NULL,
	completed_at INTEGER,
	UNIQUE (user_id, device_id, direction, idempotency_key),
	FOREIGN KEY (user_id, device_id)
		REFERENCES workspace_sync_devices(user_id, id)
		ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_workspace_sync_batches_user_created
	ON workspace_sync_batches(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_sync_batches_device_direction
	ON workspace_sync_batches(user_id, device_id, direction, created_at DESC);

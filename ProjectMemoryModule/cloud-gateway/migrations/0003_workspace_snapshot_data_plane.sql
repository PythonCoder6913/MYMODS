-- PMM Cloud Gateway: consent-gated workspace snapshot storage.
-- Snapshot content is stored only after the owner explicitly enables Cloud Sync.
CREATE TABLE IF NOT EXISTS workspace_snapshots (
	user_id TEXT PRIMARY KEY,
	payload_json TEXT NOT NULL,
	version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
	byte_size INTEGER NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
	updated_at INTEGER NOT NULL
);

-- PMM Cloud Gateway: pairing sessions and per-client credentials.
-- Pairing codes and bearer credentials are NEVER stored in plaintext.

CREATE TABLE IF NOT EXISTS pairing_sessions (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	client_name TEXT NOT NULL,
	client_type TEXT NOT NULL DEFAULT 'mcp',
	scope_json TEXT NOT NULL,
	permissions_json TEXT NOT NULL,
	pairing_code_hash TEXT NOT NULL UNIQUE,
	status TEXT NOT NULL DEFAULT 'pending'
		CHECK (status IN ('pending', 'approved', 'consumed', 'expired', 'revoked')),
	expires_at INTEGER NOT NULL,
	approved_at INTEGER,
	consumed_at INTEGER,
	created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pairing_sessions_user_created
	ON pairing_sessions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pairing_sessions_expiry
	ON pairing_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_pairing_sessions_status_expiry
	ON pairing_sessions(status, expires_at);

CREATE TABLE IF NOT EXISTS connection_credentials (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	pairing_session_id TEXT,
	client_name TEXT NOT NULL,
	client_type TEXT NOT NULL DEFAULT 'mcp',
	scope_json TEXT NOT NULL,
	permissions_json TEXT NOT NULL,
	credential_hash TEXT NOT NULL UNIQUE,
	status TEXT NOT NULL DEFAULT 'active'
		CHECK (status IN ('active', 'revoked', 'expired')),
	expires_at INTEGER,
	created_at INTEGER NOT NULL,
	last_used_at INTEGER,
	revoked_at INTEGER,
	FOREIGN KEY (pairing_session_id) REFERENCES pairing_sessions(id)
);

CREATE INDEX IF NOT EXISTS idx_connection_credentials_user
	ON connection_credentials(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_connection_credentials_status
	ON connection_credentials(status, expires_at);

-- A pairing session can issue at most one credential, including under concurrent exchanges.
CREATE UNIQUE INDEX IF NOT EXISTS idx_connection_credentials_pairing_session
	ON connection_credentials(pairing_session_id)
	WHERE pairing_session_id IS NOT NULL;

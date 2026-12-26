# PMM Cloud Gateway

Production-facing integration gateway for PMM. This module is separate from `mcp-bridge/`, which remains the local/developer integration path.

## Responsibilities

- Authenticate PMM users through the selected identity provider.
- Create short-lived, single-use client pairing sessions.
- Exchange an approved pairing session for a client-specific credential.
- Store credential hashes, never reusable plaintext bearer credentials.
- Enforce user, Project scope, and Read / Change permissions on every request.
- Support per-client revocation and expiration.
- Expose MCP and, later, REST transports through one authorization layer.

## Current status

**Pairing foundation only. Not deployable and not production-ready.**

The initial D1 migration defines:

- `pairing_sessions`: short-lived pairing state, user binding, requested scope, permissions, approval and consumption state.
- `connection_credentials`: per-client credentials, scope, permissions, expiration, last-use and revocation state.

The schema intentionally does not store raw pairing codes or raw access tokens. A partial unique index guarantees at most one credential per pairing session.

## Security invariants

1. Every pairing session belongs to one authenticated PMM user.
2. Pairing sessions are short-lived and single-use.
3. A session is bound to one client identity/type, explicit scope, and explicit permissions.
4. A credential is unique to one client connection.
5. Revoking one credential must not affect other connections.
6. Every MCP request must re-check credential status, expiration, user ownership, scope, and permissions.
7. Local Bridge sync tokens and Cloud Gateway credentials are separate credential domains.
8. Connecting an AI client must never silently upload browser-local PMM data.

## Planned implementation order

1. Identity-provider integration and verified user-session middleware.
2. Pairing-session creation, approval, expiry, and atomic single-use exchange. The initial API routes are implemented; the browser authorization UX and abuse controls are not.
3. Credential issuance, hash verification, rotation, and revocation.
4. MCP authorization and tool routing using the existing PMM tool contracts.
5. Explicit cloud-backed or user-authorized encrypted-replica data source.
6. PMM Web Connect UX.

## Authentication foundation\n\nThe Worker exposes `GET /v1/session`, which verifies a Supabase Auth access token using the project's HTTPS JWKS endpoint. It checks the issuer, `authenticated` audience, signing algorithm, subject, and role. The endpoint returns only the authenticated user ID and role. Configure `SUPABASE_URL` as a Worker environment variable. Do not use the Supabase service-role key in the browser or this JWT verification path.\n\nThe Worker health endpoint reports `ready: false` until pairing, credential issuance, authorization, and data routing are implemented.\n\n## Browser CORS configuration

The Worker uses an exact HTTPS origin allowlist for browser requests. Configure the non-secret `WEB_ORIGINS` Worker variable as a comma-separated list of deployed PMM Web origins, for example:

```text
WEB_ORIGINS=https://pmm.example.com,https://staging-pmm.example.com
```

Do not use `*`, URL paths, or untrusted preview origins. Browser preflight requests are limited to `GET` and `POST` with `Authorization` and `Content-Type` headers. CORS is not authentication; protected routes still require a verified Supabase access token. Local development origins must be explicitly added to the allowlist when needed.

## Deployment prerequisites

The implementation will target Cloudflare Workers + D1 and Supabase Auth, subject to completing issuer/JWKS validation, key management, abuse controls, and deployment configuration. No production credentials or database identifiers belong in this repository.

Do not configure a live deployment until the authentication and authorization flows have been implemented and tested.


## Implemented pairing API (initial contract)

- `POST /v1/pairings` — requires a verified Supabase user JWT. Accepts `clientName`, `clientType` (`mcp`, `rest`, or `sdk`), a non-empty `scope` array, and explicit `permissions` (`read` and/or `change`). Returns a high-entropy, short-lived pairing code once.
- `POST /v1/pairings/approve` — requires the same authenticated PMM account that owns the pairing. Requires the pairing ID and code, and only approves a still-pending, unexpired request.
- `POST /v1/pairings/exchange` — accepts the pairing ID and code, and returns a client-specific 90-day bearer credential only after approval. The exchange is transactional and single-use.

- `GET /v1/credential` — validates a client Bearer credential, rejects unknown, expired, or revoked credentials, and updates `last_used_at`. Returns client metadata, scope, permissions, and expiry only; never returns the credential itself.
- `GET /v1/credentials` — requires the owning Supabase user session and lists that user's credential metadata without hashes or raw tokens.
- `POST /v1/credentials/revoke` — requires the owning Supabase user session and accepts `credentialId`; revokes only an active credential owned by that user.

The raw pairing code and bearer credential are returned only to the caller at issuance time; only SHA-256 hashes are persisted. The exchange route is intentionally unauthenticated because it is the client hand-off step, so production deployment still requires edge rate limits, abuse monitoring, and careful handling of the one-time code. The current API is a backend foundation, not yet the final zero-copy browser/OAuth onboarding flow. Do not expose these endpoints publicly until those controls and the PMM Web approval experience are complete.

## PMM Web configuration foundation

The Web app now has a validated public configuration module at `user_interface/web/src/cloud/cloudConfig.js` and an environment template at `user_interface/web/.env.example`.

Set these values in the Web app's local environment when the services exist:

- `VITE_PMM_CLOUD_GATEWAY_URL`: HTTPS origin of the deployed Worker.
- `VITE_SUPABASE_URL`: HTTPS Supabase project URL.
- `VITE_SUPABASE_ANON_KEY`: browser-safe publishable/anon key only.

These values are not credentials for a user session. The browser must obtain a real Supabase Auth access token after sign-in before calling protected Gateway routes. Never place a Supabase service-role key in a `VITE_*` variable. The UI configuration module validates HTTPS origins and reports missing settings; it does not create an authenticated session or enable pairing approval by itself.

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

**Foundation only. Not deployable and not production-ready.**

The initial D1 migration defines:

- `pairing_sessions`: short-lived pairing state, user binding, requested scope, permissions, approval and consumption state.
- `connection_credentials`: per-client credentials, scope, permissions, expiration, last-use and revocation state.

The schema intentionally does not store raw pairing codes or raw access tokens.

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
2. Pairing-session creation, approval, expiry, and atomic single-use exchange.
3. Credential issuance, hash verification, rotation, and revocation.
4. MCP authorization and tool routing using the existing PMM tool contracts.
5. Explicit cloud-backed or user-authorized encrypted-replica data source.
6. PMM Web Connect UX.

## Authentication foundation\n\nThe Worker exposes `GET /v1/session`, which verifies a Supabase Auth access token using the project's HTTPS JWKS endpoint. It checks the issuer, `authenticated` audience, signing algorithm, subject, and role. The endpoint returns only the authenticated user ID and role. Configure `SUPABASE_URL` as a Worker environment variable. Do not use the Supabase service-role key in the browser or this JWT verification path.\n\nThe Worker health endpoint reports `ready: false` until pairing, credential issuance, authorization, and data routing are implemented.\n\n## Deployment prerequisites

The implementation will target Cloudflare Workers + D1 and Supabase Auth, subject to completing issuer/JWKS validation, key management, abuse controls, and deployment configuration. No production credentials or database identifiers belong in this repository.

Do not configure a live deployment until the authentication and authorization flows have been implemented and tested.

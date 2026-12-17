const AUTH_FIELD_TYPES = new Set(["text", "password", "email", "url"]);
const AUTH_METHOD_TYPES = new Set(["manual", "oauth2"]);

function isHttpsUrl(value, label) {
	let parsed;
	try {
		parsed = new URL(value);
	} catch {
		throw new Error(label + " must be a valid HTTPS URL.");
	}
	if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) {
		throw new Error(label + " must use HTTPS and cannot contain credentials or a fragment.");
	}
	return parsed;
}

export function validateAuthenticationManifest(authentication, permissions = {}) {
	if (authentication === undefined || authentication === null) {
		return { methods: [{ type: "none", label: "No authentication required" }] };
	}
	if (!authentication || typeof authentication !== "object" || Array.isArray(authentication)) {
		throw new Error("Authentication declaration must be an object.");
	}
	const methods = authentication.methods;
	if (!Array.isArray(methods) || methods.length < 1 || methods.length > 2) {
		throw new Error("Authentication must declare one or two methods.");
	}
	const seenTypes = new Set();
	for (const method of methods) {
		if (!method || !AUTH_METHOD_TYPES.has(method.type) || seenTypes.has(method.type)) {
			throw new Error("Authentication methods must be unique manual or oauth2 declarations.");
		}
		seenTypes.add(method.type);
		if (method.type === "manual") {
			if (!Array.isArray(method.fields) || method.fields.length < 1 || method.fields.length > 20) {
				throw new Error("Manual authentication must declare between 1 and 20 fields.");
			}
			const fieldIds = new Set();
			for (const field of method.fields) {
				if (!field || !/^[a-z][a-z0-9_]{0,39}$/.test(field.id || "") || fieldIds.has(field.id)) {
					throw new Error("Manual authentication field IDs must be unique lowercase identifiers.");
				}
				fieldIds.add(field.id);
				if (!field.label || typeof field.label !== "string" || field.label.length > 80) {
					throw new Error("Each authentication field needs a label of at most 80 characters.");
				}
				if (!AUTH_FIELD_TYPES.has(field.type || "text")) {
					throw new Error("Unsupported authentication field type: " + field.type);
				}
				if (field.required !== undefined && typeof field.required !== "boolean") {
					throw new Error("Authentication field required must be a boolean.");
				}
				if (field.secret !== undefined && typeof field.secret !== "boolean") {
					throw new Error("Authentication field secret must be a boolean.");
				}
			}
		}
		if (method.type === "oauth2") {
			const authorization = isHttpsUrl(method.authorizationUrl, "OAuth authorizationUrl");
			const token = isHttpsUrl(method.tokenUrl, "OAuth tokenUrl");
			if (!method.clientId || typeof method.clientId !== "string" || method.clientId.length > 512) {
				throw new Error("OAuth requires a public clientId. Client secrets must never be embedded in a provider manifest.");
			}
			if (method.clientSecret !== undefined) {
				throw new Error("OAuth clientSecret is not allowed in a provider manifest. Use Authorization Code with PKCE and a public client.");
			}
			if (method.scopes !== undefined && (!Array.isArray(method.scopes) || method.scopes.some((scope) => typeof scope !== "string" || scope.length > 128))) {
				throw new Error("OAuth scopes must be an array of short strings.");
			}
			const networkHosts = permissions.network?.hosts || [];
			if (!networkHosts.map((host) => String(host).toLowerCase()).includes(token.hostname.toLowerCase())) {
				throw new Error("OAuth tokenUrl hostname must be included in the provider's declared network permission hosts.");
			}
			if (authorization.origin === token.origin && authorization.hostname !== token.hostname) {
				throw new Error("OAuth endpoint configuration is inconsistent.");
			}
			if (method.redirectUri !== undefined) isHttpsUrl(method.redirectUri, "OAuth redirectUri");
		}
	}
	return authentication;
}

function toBase64Url(bytes) {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

export async function createOAuthPkceRequest(method, redirectUri) {
	if (!method || method.type !== "oauth2") throw new Error("An OAuth 2.0 method is required.");
	const verifierBytes = crypto.getRandomValues(new Uint8Array(32));
	const stateBytes = crypto.getRandomValues(new Uint8Array(24));
	const verifier = toBase64Url(verifierBytes);
	const state = toBase64Url(stateBytes);
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	const challenge = toBase64Url(new Uint8Array(digest));
	const url = isHttpsUrl(method.authorizationUrl, "OAuth authorizationUrl");
	url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", method.clientId);
	url.searchParams.set("redirect_uri", redirectUri || method.redirectUri || "");
	url.searchParams.set("code_challenge", challenge);
	url.searchParams.set("code_challenge_method", "S256");
	url.searchParams.set("state", state);
	if (Array.isArray(method.scopes) && method.scopes.length) url.searchParams.set("scope", method.scopes.join(" "));
	return { authorizationUrl: url.href, state, verifier, redirectUri: redirectUri || method.redirectUri || "" };
}

export function validateManualAuthenticationInput(method, values) {
	if (!method || method.type !== "manual" || !Array.isArray(method.fields)) {
		throw new Error("A manual authentication method is required.");
	}
	const result = {};
	for (const field of method.fields) {
		const value = values?.[field.id];
		if (field.required !== false && (typeof value !== "string" || !value.trim())) {
			throw new Error(field.label + " is required.");
		}
		if (value !== undefined && typeof value !== "string") {
			throw new Error(field.label + " must be text.");
		}
		if (typeof value === "string" && value.length > 4096) {
			throw new Error(field.label + " exceeds the 4096-character limit.");
		}
		if (value !== undefined) result[field.id] = value;
	}
	return result;
}


export async function exchangeOAuthAuthorizationCode(method, code, verifier, redirectUri) {
	if (!method || method.type !== "oauth2") throw new Error("An OAuth 2.0 method is required.");
	if (typeof code !== "string" || !code || typeof verifier !== "string" || !verifier) {
		throw new Error("OAuth authorization code or PKCE verifier is missing.");
	}
	const endpoint = isHttpsUrl(method.tokenUrl, "OAuth tokenUrl");
	const body = new URLSearchParams({
		grant_type: "authorization_code",
		code,
		redirect_uri: redirectUri,
		client_id: method.clientId,
		code_verifier: verifier,
	});
	const response = await fetch(endpoint.href, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
		body: body.toString(),
		credentials: "omit",
		redirect: "error",
		referrerPolicy: "no-referrer",
	});
	const text = await response.text();
	if (text.length > 1024 * 1024) throw new Error("OAuth token response exceeds 1 MB.");
	let payload;
	try { payload = JSON.parse(text); } catch { throw new Error("OAuth token endpoint did not return valid JSON."); }
	if (!response.ok) throw new Error(payload.error_description || payload.error || ("OAuth token request failed (HTTP " + response.status + ")."));
	if (typeof payload.access_token !== "string" || !payload.access_token) {
		throw new Error("OAuth token response did not contain an access_token.");
	}
	return {
		accessToken: payload.access_token,
		tokenType: typeof payload.token_type === "string" ? payload.token_type : "Bearer",
		expiresIn: Number.isFinite(Number(payload.expires_in)) ? Number(payload.expires_in) : null,
		scope: typeof payload.scope === "string" ? payload.scope : "",
	};
}

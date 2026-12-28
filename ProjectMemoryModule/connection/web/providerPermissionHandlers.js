import { handleProviderPrivateStorage } from "../../storage/web/providerPrivateStorage";

const MAX_BODY_SIZE = 25 * 1024 * 1024;
const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const ALLOWED_HEADERS = new Set(["accept", "content-type", "authorization", "x-api-key", "if-match", "if-none-match"]);

function createNetworkHandler(networkPermission) {
	const hosts = Array.isArray(networkPermission?.hosts)
		? networkPermission.hosts.map((host) => String(host).toLowerCase())
		: [];

	return async (request) => {
		if (!hosts.length) throw new Error("The provider manifest must declare exact HTTPS network hosts.");
		const url = new URL(request?.url);
		if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || !hosts.includes(url.hostname.toLowerCase())) {
			throw new Error("Network request is outside the provider's approved HTTPS host list.");
		}
		const method = String(request.method || "GET").toUpperCase();
		if (!ALLOWED_METHODS.has(method)) throw new Error("Network method is not allowed.");
		const headers = new Headers();
		for (const [name, value] of Object.entries(request.headers || {})) {
			if (!ALLOWED_HEADERS.has(name.toLowerCase())) throw new Error("Network header is not allowed: " + name);
			headers.set(name, String(value));
		}
		let body;
		if (request.body !== undefined && request.body !== null && method !== "GET" && method !== "DELETE") {
			body = typeof request.body === "string" ? request.body : JSON.stringify(request.body);
			if (new TextEncoder().encode(body).length > MAX_BODY_SIZE) throw new Error("Network request body exceeds 25 MB.");
		}
		const response = await fetch(url.href, {
			method,
			headers,
			body,
			credentials: "omit",
			redirect: "error",
			referrerPolicy: "no-referrer",
		});
		const text = await response.text();
		if (new TextEncoder().encode(text).length > MAX_BODY_SIZE) {
			throw new Error("Network response exceeds 25 MB.");
		}
		const responseHeaders = {};
		for (const name of ["content-type", "etag", "last-modified", "retry-after"]) {
			const value = response.headers.get(name);
			if (value) responseHeaders[name] = value;
		}
		return { status: response.status, ok: response.ok, headers: responseHeaders, body: text };
	};
}

export function createProviderPermissionHandlers(provider) {
	const handlers = {};
	if (provider.permissions?.network) {
		handlers.network = createNetworkHandler(provider.permissions.network);
	}
	if (provider.permissions?.storage) {
		handlers.storage = (request) => handleProviderPrivateStorage(provider.id, request);
	}
	return handlers;
}

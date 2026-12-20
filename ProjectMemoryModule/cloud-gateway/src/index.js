import { authenticateRequest } from "./auth.js";

const JSON_HEADERS = {
	"Content-Type": "application/json; charset=utf-8",
	"Cache-Control": "no-store",
	"X-Content-Type-Options": "nosniff"
};

function json(status, body) {
	return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);

		if (request.method === "GET" && url.pathname === "/health") {
			return json(200, {
				name: "PMM Cloud Gateway",
				status: "identity-foundation",
				ready: false,
				capabilities: ["supabase-jwt-verification"],
				reason: "Pairing, credential issuance, and MCP routes are not implemented yet."
			});
		}

		if (url.pathname === "/v1/session" && request.method === "GET") {
			const auth = await authenticateRequest(request, env);
			if (!auth.ok) return auth.response;
			return json(200, {
				authenticated: true,
				user: auth.user
			});
		}

		if (url.pathname.startsWith("/v1/")) {
			return json(501, {
				error: "not_implemented",
				message: "This Cloud Gateway route is not available yet."
			});
		}

		return json(404, { error: "not_found" });
	}
};

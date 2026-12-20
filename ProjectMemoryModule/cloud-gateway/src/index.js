const JSON_HEADERS = {
	"Content-Type": "application/json; charset=utf-8",
	"Cache-Control": "no-store",
	"X-Content-Type-Options": "nosniff"
};

function json(status, body, extraHeaders = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { ...JSON_HEADERS, ...extraHeaders }
	});
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);

		if (request.method === "GET" && url.pathname === "/health") {
			return json(200, {
				name: "PMM Cloud Gateway",
				status: "scaffold",
				ready: false,
				reason: "Authentication and pairing routes are not implemented yet."
			});
		}

		if (url.pathname.startsWith("/v1/")) {
			return json(501, {
				error: "not_implemented",
				message: "Cloud Gateway authentication and connection routes are not available yet."
			});
		}

		return json(404, { error: "not_found" });
	}
};

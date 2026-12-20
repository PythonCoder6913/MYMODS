import { createRemoteJWKSet, jwtVerify } from "jose";

const jwksCache = new Map();
const ALLOWED_ALGORITHMS = ["ES256", "ES384", "EdDSA", "RS256"];

function getBearer(request) {
	return /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "")?.[1] || "";
}

function getJwks(supabaseUrl) {
	const jwksUrl = new URL("/auth/v1/.well-known/jwks.json", supabaseUrl).toString();
	if (!jwksCache.has(jwksUrl)) {
		jwksCache.set(jwksUrl, createRemoteJWKSet(new URL(jwksUrl)));
	}
	return jwksCache.get(jwksUrl);
}

export async function authenticateRequest(request, env) {
	const token = getBearer(request);
	if (!token) {
		return { ok: false, response: unauthorized() };
	}

	if (!env.SUPABASE_URL) {
		return {
			ok: false,
			response: new Response(JSON.stringify({
				error: "service_not_configured",
				message: "Supabase Auth is not configured for this deployment."
			}), {
				status: 503,
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					"Cache-Control": "no-store",
					"X-Content-Type-Options": "nosniff"
				}
			})
		};
	}

	try {
		const supabaseUrl = new URL(env.SUPABASE_URL);
		if (supabaseUrl.protocol !== "https:") throw new Error("Supabase URL must use HTTPS.");
		const issuer = new URL("/auth/v1", supabaseUrl).toString().replace(/\/$/, "");
		const { payload } = await jwtVerify(token, getJwks(supabaseUrl), {
			issuer,
			audience: "authenticated",
			algorithms: ALLOWED_ALGORITHMS
		});

		if (typeof payload.sub !== "string" || !payload.sub || payload.role !== "authenticated") {
			return { ok: false, response: unauthorized() };
		}

		return {
			ok: true,
			user: {
				id: payload.sub,
				role: payload.role
			}
		};
	} catch {
		return { ok: false, response: unauthorized() };
	}
}

function unauthorized() {
	return new Response(JSON.stringify({ error: "unauthorized" }), {
		status: 401,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
			"WWW-Authenticate": "Bearer",
			"X-Content-Type-Options": "nosniff"
		}
	});
}

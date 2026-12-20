import { createClient } from "@supabase/supabase-js";
import { cloudConfig } from "./cloudConfig";

let client = null;

export function getSupabaseClient() {
	if (!cloudConfig.supabaseUrl || !cloudConfig.supabaseAnonKey) return null;
	if (!client) {
		client = createClient(cloudConfig.supabaseUrl, cloudConfig.supabaseAnonKey, {
			auth: {
				persistSession: true,
				autoRefreshToken: true,
				detectSessionInUrl: true
			}
		});
	}
	return client;
}

export async function getCloudAccessToken() {
	const supabase = getSupabaseClient();
	if (!supabase) throw new Error("Supabase Auth is not configured.");
	const { data, error } = await supabase.auth.getSession();
	if (error) throw error;
	if (!data.session?.access_token) throw new Error("Sign in to your PMM Cloud account first.");
	return data.session.access_token;
}

export async function cloudFetch(pathname, options = {}) {
	const { gatewayUrl } = await import("./cloudConfig");
	if (!gatewayUrl.gatewayUrl) throw new Error("PMM Cloud Gateway URL is not configured.");
	const accessToken = await getCloudAccessToken();
	const headers = new Headers(options.headers || {});
	headers.set("Authorization", "Bearer " + accessToken);
	if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
	const path = String(pathname || "").replace(/^\/+/, "");
	const response = await fetch(new URL(path, gatewayUrl.gatewayUrl + "/"), {
		...options,
		headers,
		credentials: "omit",
		redirect: "error"
	});
	const payload = await response.json().catch(() => ({}));
	if (!response.ok) {
		throw new Error(payload.error || "PMM Cloud request failed with HTTP " + response.status + ".");
	}
	return payload;
}

const gatewayUrl = (import.meta.env.VITE_PMM_CLOUD_GATEWAY_URL || "").trim();
const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || "").trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();

function normalizeHttpsUrl(value) {
	if (!value) return "";
	try {
		const url = new URL(value);
		if (url.protocol !== "https:") return "";
		return url.origin;
	} catch {
		return "";
	}
}

export const cloudConfig = Object.freeze({
	gatewayUrl: normalizeHttpsUrl(gatewayUrl),
	supabaseUrl: normalizeHttpsUrl(supabaseUrl),
	supabaseAnonKey,
	get isConfigured() {
		return Boolean(this.gatewayUrl && this.supabaseUrl && this.supabaseAnonKey);
	},
	get missingSettings() {
		return [
			!this.gatewayUrl && "VITE_PMM_CLOUD_GATEWAY_URL",
			!this.supabaseUrl && "VITE_SUPABASE_URL",
			!this.supabaseAnonKey && "VITE_SUPABASE_ANON_KEY"
		].filter(Boolean);
	}
});

export function cloudApiUrl(pathname) {
	if (!cloudConfig.gatewayUrl) {
		throw new Error("PMM Cloud Gateway URL is not configured.");
	}
	const path = String(pathname || "").replace(/^\/+/, "");
	return new URL(path, cloudConfig.gatewayUrl + "/").toString();
}

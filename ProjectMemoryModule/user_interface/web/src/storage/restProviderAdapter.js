function createRestProviderSource(adapter) {
	const config = JSON.stringify(adapter);
	return `(() => {
		const config = ${config};
		let connected = false;
		let credentials = {};

		function buildHeaders() {
			const headers = { Accept: "application/json" };
			if (config.authentication === "api-key") {
				const key = credentials[config.credentialField];
				if (!key) throw new Error("API key is missing. Connect the provider again.");
				headers[config.authHeader || "X-API-Key"] = key;
			} else if (config.authentication === "bearer") {
				const token = credentials[config.credentialField];
				if (!token) throw new Error("Bearer token is missing. Connect the provider again.");
				headers.Authorization = "Bearer " + token;
			}
			return headers;
		}

		async function request(context, method, path, body) {
			if (!connected) throw new Error("Connect the provider before transferring data.");
			const url = new URL(path, config.baseUrl);
			if (url.origin !== new URL(config.baseUrl).origin) throw new Error("REST endpoint must stay on the configured API origin.");
			const headers = buildHeaders();
			if (body !== undefined) headers["Content-Type"] = "application/json";
			const result = await context.request("network", {
				url: url.href,
				method,
				headers,
				...(body === undefined ? {} : { body: JSON.stringify(body) })
			});
			if (!result.ok) {
				throw new Error("REST API request failed (HTTP " + result.status + ").");
			}
			return result;
		}

		globalThis.PMMProvider = {
			async initialize() {
				return { ready: true, adapter: "REST", baseUrl: config.baseUrl };
			},
			async connect(input) {
				credentials = input || {};
				if (config.authentication !== "none" && !credentials[config.credentialField]) {
					throw new Error("Required API credential is missing.");
				}
				connected = true;
				return { connected: true, message: "REST provider credentials loaded for this session." };
			},
			async disconnect() {
				connected = false;
				credentials = {};
				return { connected: false };
			},
			async upload(bundle, context) {
				const result = await request(context, config.upload.method, config.upload.path, bundle);
				return { ok: true, status: result.status, message: "Workspace bundle sent to the REST endpoint." };
			},
			async download(context) {
				const result = await request(context, config.download.method, config.download.path);
				let bundle;
				try { bundle = JSON.parse(result.body); }
				catch { throw new Error("Download endpoint must return the PMM workspace bundle as JSON."); }
				return bundle;
			},
			async deleteWorkspace(context) {
				if (!config.delete) return { deleted: false, message: "No delete endpoint is configured." };
				const result = await request(context, config.delete.method, config.delete.path);
				return { deleted: true, status: result.status };
			}
		};
	})();`;
}

export function createRestProviderPackage(manifest) {
	const adapter = manifest?.adapter;
	if (!adapter || adapter.type !== "rest" || !adapter.baseUrl || !adapter.upload?.path || !adapter.download?.path) {
		throw new Error("A complete REST adapter configuration is required.");
	}
	const source = createRestProviderSource(adapter);
	const content = new TextEncoder().encode(source);
	return {
		files: [{ path: manifest.runtime.entry, content }],
		fileCount: 1,
		archiveSize: content.byteLength,
		expandedSize: content.byteLength,
	};
}

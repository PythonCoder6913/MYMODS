const DEFAULT_TIMEOUT = 10000;

function createDeferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function escapeScriptEndings(source) {
	return source.replace(/<\/script/gi, "<\\/script");
}

function buildSandboxDocument(source, token, apiVersion) {
	const safeSource = escapeScriptEndings(source);
	const bootstrap = `
(() => {
	const token = ${JSON.stringify(token)};
	const pending = new Map();
	let nextId = 1;
	const provider = globalThis.PMMProvider;
	const send = (message) => parent.postMessage({ ...message, token }, "*");
	const request = (permission, payload) => {
		const id = nextId++;
		return new Promise((resolve, reject) => {
			pending.set(id, { resolve, reject });
			send({ type: "permission-request", id, permission, payload });
		});
	};
	const context = Object.freeze({
		apiVersion: ${JSON.stringify(apiVersion)},
		request,
	});
	window.addEventListener("message", async (event) => {
		if (event.source !== parent || event.data?.token !== token) return;
		const message = event.data;
		if (message.type === "permission-result") {
			const task = pending.get(message.id);
			if (!task) return;
			pending.delete(message.id);
			if (message.ok) task.resolve(message.result);
			else task.reject(new Error(message.error || "Provider permission request failed."));
			return;
		}
		if (message.type !== "provider-call") return;
		try {
			if (!provider || typeof provider[message.method] !== "function") {
				throw new Error("Provider method is not implemented: " + message.method);
			}
			const result = await provider[message.method](...(message.args || []), context);
			send({ type: "provider-result", id: message.id, ok: true, result });
		} catch (error) {
			send({ type: "provider-result", id: message.id, ok: false, error: String(error?.message || error) });
		}
	});
	if (!provider || typeof provider !== "object") {
		send({ type: "runtime-error", error: "provider.js must assign an object to globalThis.PMMProvider." });
		return;
	}
	send({ type: "runtime-ready" });
})();
`;
	return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; object-src 'none'"></head><body><script>${safeSource}</script><script>${bootstrap}</script></body></html>`;
}

/**
 * Runs untrusted provider JavaScript inside an opaque-origin sandboxed iframe.
 * The provider receives only the explicit RPC bridge and granted permission handlers.
 */
export function createJavaScriptProviderRuntime({
	manifest,
	files,
	grantedPermissions = [],
	permissionHandlers = {},
	timeoutMs = DEFAULT_TIMEOUT,
}) {
	if (!manifest || manifest.runtime?.type !== "javascript") {
		throw new Error("This runtime only supports JavaScript providers.");
	}
	const entry = files?.find((file) => file.path === manifest.runtime.entry);
	if (!entry?.content) throw new Error("Provider runtime entry file is missing.");
	const source = new TextDecoder().decode(entry.content);
	const token = crypto.randomUUID();
	const iframe = document.createElement("iframe");
	iframe.setAttribute("sandbox", "allow-scripts");
	iframe.setAttribute("aria-hidden", "true");
	iframe.tabIndex = -1;
	iframe.style.cssText = "position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none";
	const pendingCalls = new Map();
	let nextCallId = 1;
	let disposed = false;
	let initialized = false;
	let readyTask;
	let readyTimer;

	const post = (message) => {
		if (disposed || !iframe.contentWindow) throw new Error("Provider runtime is disposed.");
		iframe.contentWindow.postMessage({ ...message, token }, "*");
	};

	const rejectPending = (error) => {
		for (const task of pendingCalls.values()) {
			clearTimeout(task.timer);
			task.reject(error);
		}
		pendingCalls.clear();
	};

	const onMessage = async (event) => {
		if (event.source !== iframe.contentWindow || event.data?.token !== token) return;
		const message = event.data;
		if (message.type === "runtime-error") {
			readyTask?.reject(new Error(message.error || "Provider runtime failed."));
			return;
		}
		if (message.type === "runtime-ready") {
			if (initialized) return;
			initialized = true;
			clearTimeout(readyTimer);
			readyTask?.resolve(true);
			return;
		}
		if (message.type === "provider-result") {
			const task = pendingCalls.get(message.id);
			if (!task) return;
			pendingCalls.delete(message.id);
			clearTimeout(task.timer);
			if (message.ok) task.resolve(message.result);
			else task.reject(new Error(message.error || "Provider method failed."));
			return;
		}
		if (message.type === "permission-request") {
			const permission = message.permission;
			const handler = permissionHandlers[permission];
			if (!grantedPermissions.includes(permission) || typeof handler !== "function") {
				post({ type: "permission-result", id: message.id, ok: false, error: "Permission is not granted or supported: " + permission });
				return;
			}
			try {
				const result = await handler(message.payload);
				post({ type: "permission-result", id: message.id, ok: true, result });
			} catch (error) {
				post({ type: "permission-result", id: message.id, ok: false, error: String(error?.message || error) });
			}
		}
	};

	window.addEventListener("message", onMessage);
	const ready = new Promise((resolve, reject) => {
		readyTask = { resolve, reject };
		readyTimer = setTimeout(() => reject(new Error("Provider runtime initialization timed out.")), timeoutMs);
	});
	iframe.srcdoc = buildSandboxDocument(source, token, manifest.runtime.apiVersion || "1.0");
	document.body.appendChild(iframe);

	async function invoke(method, ...args) {
		if (disposed) throw new Error("Provider runtime is disposed.");
		await ready;
		const id = nextCallId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				pendingCalls.delete(id);
				reject(new Error("Provider method timed out: " + method));
			}, timeoutMs);
			pendingCalls.set(id, { resolve, reject, timer });
			try {
				post({ type: "provider-call", id, method, args });
			} catch (error) {
				clearTimeout(timer);
				pendingCalls.delete(id);
				reject(error);
			}
		});
	}

	return {
		ready,
		invoke,
		async initialize() {
			await ready;
			return invoke("initialize");
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			clearTimeout(readyTimer);
			rejectPending(new Error("Provider runtime was disposed."));
			window.removeEventListener("message", onMessage);
			iframe.remove();
		},
	};
}

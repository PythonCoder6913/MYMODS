import { createMcpConnectionAdapter } from "./mcpConnectionAdapter";
import { createPmmConnectionSdk } from "./connectionSdkAdapter";

const PROTOCOLS = {
	mcp: {
		id: "mcp",
		name: "Model Context Protocol",
		status: "adapter-available",
		transport: "server-required",
		createAdapter: (connection) => createMcpConnectionAdapter({ connectionId: connection.id })
	},
	rest: {
		id: "rest",
		name: "REST API",
		status: "planned",
		transport: "gateway-required"
	},
	sdk: {
		id: "sdk",
		name: "PMM SDK",
		status: "adapter-available",
		transport: "in-process",
		createAdapter: (connection) => createPmmConnectionSdk({ connectionId: connection.id })
	}
};

export function getConnectionProtocols() {
	return Object.values(PROTOCOLS).map((protocol) => {
		const metadata = { ...protocol };
		delete metadata.createAdapter;
		return metadata;
	});
}

export function getConnectionProtocol(protocolId) {
	const protocol = PROTOCOLS[protocolId];
	if (!protocol) throw new Error("Unsupported connection protocol: " + protocolId);
	const metadata = { ...protocol };
	delete metadata.createAdapter;
	return metadata;
}

export function createConnectionProtocolAdapter(connection) {
	if (!connection?.id || !connection.protocol) throw new Error("A saved connection is required.");
	const protocol = PROTOCOLS[connection.protocol];
	if (!protocol) throw new Error("Unsupported connection protocol: " + connection.protocol);
	if (!protocol.createAdapter) {
		throw new Error(protocol.name + " does not have a runnable adapter yet.");
	}
	return protocol.createAdapter(connection);
}

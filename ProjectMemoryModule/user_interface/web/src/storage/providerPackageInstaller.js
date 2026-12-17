const MAX_ARCHIVE_BYTES = 5 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 12 * 1024 * 1024;
const MAX_FILES = 100;
const decoder = new TextDecoder("utf-8", { fatal: true });

function findEndOfCentralDirectory(view) {
	const minimum = Math.max(0, view.byteLength - 22 - 65535);
	for (let offset = view.byteLength - 22; offset >= minimum; offset -= 1) {
		if (view.getUint32(offset, true) === 0x06054b50) return offset;
	}
	throw new Error("Invalid ZIP: end-of-directory record was not found.");
}

function safePackagePath(path) {
	if (!path || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
	const parts = path.split("/");
	return parts.every((part) => part !== ".." && part !== ".");
}

function crc32(bytes) {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i += 1) {
		crc ^= bytes[i];
		for (let bit = 0; bit < 8; bit += 1) {
			crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

async function inflateRaw(bytes) {
	if (typeof DecompressionStream === "undefined") {
		throw new Error("This browser does not support ZIP decompression required by provider packages.");
	}
	let stream;
	try {
		stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	} catch {
		throw new Error("This browser does not support the ZIP deflate format. Try a ZIP using stored entries or a newer browser.");
	}
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function inspectProviderArchive(file) {
	if (!(file instanceof Blob)) throw new Error("Choose a provider package file.");
	if (file.size > MAX_ARCHIVE_BYTES) throw new Error("Provider package exceeds the 5 MB compressed size limit.");
	if (!file.name?.toLowerCase().endsWith(".pmm-provider")) {
		throw new Error("Provider package must use the .pmm-provider extension.");
	}

	const archive = await file.arrayBuffer();
	const view = new DataView(archive);
	const bytes = new Uint8Array(archive);
	const eocd = findEndOfCentralDirectory(view);
	const diskNumber = view.getUint16(eocd + 4, true);
	const centralDisk = view.getUint16(eocd + 6, true);
	const diskEntries = view.getUint16(eocd + 8, true);
	const totalEntries = view.getUint16(eocd + 10, true);
	const centralSize = view.getUint32(eocd + 12, true);
	const centralOffset = view.getUint32(eocd + 16, true);

	if (diskNumber !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) {
		throw new Error("Multi-disk ZIP packages are not supported.");
	}
	if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
		throw new Error("ZIP64 provider packages are not supported in this version.");
	}
	if (totalEntries < 1 || totalEntries > MAX_FILES) throw new Error("Provider package must contain between 1 and 100 files.");
	if (centralOffset + centralSize > eocd) throw new Error("Invalid ZIP central directory bounds.");

	const files = new Map();
	let cursor = centralOffset;
	let expandedTotal = 0;

	for (let index = 0; index < totalEntries; index += 1) {
		if (cursor + 46 > archive.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
			throw new Error("Invalid ZIP central directory entry.");
		}
		const madeBy = view.getUint16(cursor + 4, true);
		const flags = view.getUint16(cursor + 8, true);
		const method = view.getUint16(cursor + 10, true);
		const expectedCrc = view.getUint32(cursor + 16, true);
		const compressedSize = view.getUint32(cursor + 20, true);
		const uncompressedSize = view.getUint32(cursor + 24, true);
		const nameLength = view.getUint16(cursor + 28, true);
		const extraLength = view.getUint16(cursor + 30, true);
		const commentLength = view.getUint16(cursor + 32, true);
		const externalAttributes = view.getUint32(cursor + 38, true);
		const localOffset = view.getUint32(cursor + 42, true);
		const recordEnd = cursor + 46 + nameLength + extraLength + commentLength;

		if (recordEnd > archive.byteLength) throw new Error("Truncated ZIP directory entry.");
		const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
		const name = decoder.decode(nameBytes);
		cursor = recordEnd;

		if (name.endsWith("/")) continue;
		if (!safePackagePath(name)) throw new Error("Unsafe package path detected: " + name);
		if (files.has(name)) throw new Error("Duplicate package path: " + name);
		if (flags & 1) throw new Error("Encrypted provider packages are not supported.");
		if (method !== 0 && method !== 8) throw new Error("Unsupported ZIP compression method for " + name);
		if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
			throw new Error("ZIP64 entries are not supported.");
		}
		if (uncompressedSize > MAX_EXPANDED_BYTES) throw new Error("A package file exceeds the expanded size limit.");

		const hostSystem = madeBy >>> 8;
		const unixMode = externalAttributes >>> 16;
		if (hostSystem === 3 && (unixMode & 0xf000) === 0xa000) {
			throw new Error("Symbolic links are not allowed in provider packages.");
		}
		if (localOffset + 30 > archive.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) {
			throw new Error("Invalid ZIP local file header for " + name);
		}
		const localNameLength = view.getUint16(localOffset + 26, true);
		const localExtraLength = view.getUint16(localOffset + 28, true);
		const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
		if (dataOffset + compressedSize > archive.byteLength) throw new Error("Truncated ZIP file data for " + name);

		const localName = decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength));
		if (localName !== name) throw new Error("ZIP entry name mismatch for " + name);

		const compressed = bytes.subarray(dataOffset, dataOffset + compressedSize);
		const content = method === 0 ? new Uint8Array(compressed) : await inflateRaw(compressed);
		if (content.byteLength !== uncompressedSize) throw new Error("Expanded size mismatch for " + name);
		if (crc32(content) !== expectedCrc) throw new Error("CRC validation failed for " + name);

		expandedTotal += content.byteLength;
		if (expandedTotal > MAX_EXPANDED_BYTES) throw new Error("Provider package exceeds the 12 MB expanded size limit.");
		files.set(name, content);
	}

	if (cursor !== centralOffset + centralSize) throw new Error("ZIP central directory size mismatch.");
	const manifestBytes = files.get("manifest.json");
	if (!manifestBytes) throw new Error("Package is missing its root manifest.json file.");

	let manifest;
	try {
		manifest = JSON.parse(decoder.decode(manifestBytes));
	} catch {
		throw new Error("manifest.json is not valid UTF-8 JSON.");
	}
	if (!manifest || manifest.manifestVersion !== 1 || !manifest.id || !manifest.name || !manifest.version) {
		throw new Error("manifest.json is missing required Provider Manifest v1 fields.");
	}
	if (!manifest.runtime || !["javascript", "wasm"].includes(manifest.runtime.type) || !manifest.runtime.entry) {
		throw new Error("manifest.json has an invalid runtime declaration.");
	}
	if (!safePackagePath(manifest.runtime.entry) || !files.has(manifest.runtime.entry)) {
		throw new Error("The runtime entry file is missing or has an unsafe path.");
	}

	return {
		manifest,
		files: Array.from(files, ([path, content]) => ({ path, content })),
		archiveSize: file.size,
		expandedSize: expandedTotal,
		fileCount: files.size,
	};
}

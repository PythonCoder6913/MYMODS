
import { useEffect, useMemo, useState } from "react";
import {
	Brain,
	Copy,
	Folder,
	FolderPlus,
	Pencil,
	Plus,
	Search,
	Trash2,
	X,
	Save,
} from "lucide-react";
import { memoryRepository } from "../../../storage/web/memoryRepository";
import StorageEditor from "./storage/StorageEditor";

export default function MemoryPage({
	title = "Project Memory",
	description = "Manage memories in this project.",
	projectId,
	onMemoryCountChange,
}) {
	const [memories, setMemories] = useState([]);
	const [folders, setFolders] = useState([]);
	const [activeFolder, setActiveFolder] = useState("all");
	const [search, setSearch] = useState("");
	const [selected, setSelected] = useState(null);

	const [contentMode, setContentMode] = useState("view");
	const [contentValue, setContentValue] = useState("");
	const [contentDirty, setContentDirty] = useState(false);

	const [editing, setEditing] = useState(false);
	const [creating, setCreating] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	const [form, setForm] = useState({
		title: "",
		description: "",
		content: "",
		folderId: "",
	});

	const [metadata, setMetadata] = useState(null);
	const [draggingMemoryId, setDraggingMemoryId] = useState("");
	const [dropTargetFolderId, setDropTargetFolderId] = useState("");

	useEffect(() => {
		let cancelled = false;

		async function loadData() {
			try {
				const [loadedFolders, loadedMemories] = await Promise.all([
					memoryRepository.getAllFolders(projectId),
					memoryRepository.getAllMemories(projectId),
				]);

				if (!cancelled) {
					setFolders(loadedFolders);
					setMemories(loadedMemories);
					setLoading(false);
				}
			} catch (err) {
				if (!cancelled) {
					setError(err.message || "Failed to load memory data.");
					setLoading(false);
				}
			}
		}

		if (projectId) {
			loadData();
		}

		return () => {
			cancelled = true;
		};
	}, [projectId]);

	const filteredMemories = useMemo(() => {
		const query = search.toLowerCase().trim();

		return memories.filter((memory) => {
			const matchesFolder =
				activeFolder === "all"
					? true
					: activeFolder === "unfiled"
						? !memory.folderId
						: memory.folderId === activeFolder;

			const matchesSearch =
				(memory.title || "").toLowerCase().includes(query) ||
				(memory.description || "").toLowerCase().includes(query) ||
				(memory.content || "").toLowerCase().includes(query);

			return matchesFolder && matchesSearch;
		});
	}, [memories, search, activeFolder]);

	async function createFolder() {
		const name = window.prompt("Enter folder name:");
		if (!name?.trim()) return;

		try {
			setError("");

			const parentId = activeFolder === "all" || activeFolder === "unfiled" ? "" : activeFolder;
			const folder = await memoryRepository.createFolder(projectId, name, parentId);

			setFolders((current) => [...current, folder]);
			setActiveFolder(folder.id);
			setSelected(null);
		} catch (err) {
			setError(err.message || "Failed to create folder.");
		}
	}

	async function renameFolder(folder) {
		const name = window.prompt("Rename folder:", folder.name);
		if (!name?.trim()) return;

		try {
			setError("");

			const updated = await memoryRepository.renameFolder(
				projectId,
				folder.id,
				name
			);

			setFolders((current) =>
				current.map((item) =>
					item.id === folder.id ? updated : item
				)
			);
		} catch (err) {
			setError(err.message || "Failed to rename folder.");
		}
	}

	async function deleteFolder(folder) {
		const confirmed = window.confirm(
			`Delete "${folder.name}"? Child folders will move up one level. Memories directly inside will move to Unfiled.`
		);

		if (!confirmed) return;

		try {
			setError("");

			await memoryRepository.deleteFolder(projectId, folder.id);

			setFolders((current) => current.filter((item) => item.id !== folder.id).map((item) => item.parentId === folder.id ? { ...item, parentId: folder.parentId || "" } : item));

			setMemories((current) =>
				current.map((memory) =>
					memory.folderId === folder.id
						? { ...memory, folderId: "" }
						: memory
				)
			);

			setSelected((current) =>
				current?.folderId === folder.id
					? { ...current, folderId: "" }
					: current
			);

			setActiveFolder("all");
		} catch (err) {
			setError(err.message || "Failed to delete folder.");
		}
	}

	function openCreate() {
		setForm({
			title: "",
			description: "",
			content: "",
			folderId:
				activeFolder === "all" || activeFolder === "unfiled"
					? ""
					: activeFolder,
		});

		setSelected(null);
		setContentMode("view");
		setContentValue("");
		setContentDirty(false);
		setMetadata(null);
		setEditing(false);
		setCreating(true);
		setError("");
	}

	function openEdit(memory) {
		setForm({
			title: memory.title || "",
			description: memory.description || "",
			content: memory.content || "",
			folderId: memory.folderId || "",
		});

		setMetadata({
			id: memory.id,
			projectId: memory.projectId,
			folderId: memory.folderId || "",
			createdAt: memory.createdAt,
			updatedAt: memory.updatedAt,
		});

		setSelected(memory);
		setContentMode("view");
		setContentValue(memory.content || "");
		setContentDirty(false);
		setCreating(false);
		setEditing(true);
		setError("");
	}

	function openMemory(memory) {
		setSelected(memory);
		setContentValue(memory.content || "");
		setContentMode("view");
		setContentDirty(false);
		setError("");
	}

	function editContent() {
		setContentMode("edit");
		setContentDirty(false);
	}

	function cancelContentEdit() {
		if (contentDirty) {
			const confirmed = window.confirm(
				"Discard unsaved changes?"
			);

			if (!confirmed) return;
		}

		setContentValue(selected.content || "");
		setContentDirty(false);
		setContentMode("view");
	}

	async function saveContent() {
		if (!selected || !contentDirty) return;

		try {
			setError("");

			const updated = await memoryRepository.updateMemory(
				projectId,
				selected.id,
				{
					title: selected.title,
					description: selected.description || "",
					content: contentValue,
					folderId: selected.folderId || "",
				}
			);

			setMemories((current) =>
				current.map((memory) =>
					memory.id === updated.id ? updated : memory
				)
			);

			setSelected(updated);
			setContentValue(updated.content || "");
			setContentDirty(false);
			setContentMode("view");
		} catch (err) {
			setError(err.message || "Failed to save content.");
		}
	}

	async function copyContent() {
		try {
			const parser = new DOMParser();
			const document = parser.parseFromString(
				selected?.content || "",
				"text/html"
			);

			const plainText = document.body.textContent || "";

			await navigator.clipboard.writeText(plainText);
			setError("");
		} catch {
			setError("Failed to copy content.");
		}
	}

	function closeMemory() {
		if (contentMode === "edit" && contentDirty) {
			const confirmed = window.confirm(
				"You have unsaved changes. Close without saving?"
			);

			if (!confirmed) return;
		}

		setSelected(null);
		setContentMode("view");
		setContentDirty(false);
		setContentValue("");
		setError("");
	}

	async function saveMemory() {
		if (!form.title.trim()) return;

		try {
			setError("");

			if (editing && selected) {
				const updated = await memoryRepository.updateMemory(
					projectId,
					selected.id,
					form
				);

				setMemories((current) =>
					current.map((memory) =>
						memory.id === selected.id ? updated : memory
					)
				);

				setSelected(updated);

				setMetadata({
					id: updated.id,
					projectId: updated.projectId,
					folderId: updated.folderId || "",
					createdAt: updated.createdAt,
					updatedAt: updated.updatedAt,
				});

				setContentValue(updated.content || "");
			} else {
				const created = await memoryRepository.createMemory(
					projectId,
					form
				);

				setMemories((current) => [created, ...current]);
				setSelected(created);
				setContentValue(created.content || "");
				setContentMode("view");
				setContentDirty(false);

				onMemoryCountChange?.((count) => count + 1);
			}

			setEditing(false);
			setCreating(false);
		} catch (err) {
			setError(err.message || "Failed to save memory.");
		}
	}

	async function deleteMemory(id) {
		const confirmed = window.confirm(
			"Are you sure you want to delete this memory?"
		);

		if (!confirmed) return;

		try {
			setError("");

			await memoryRepository.deleteMemory(projectId, id);

			setMemories((current) =>
				current.filter((memory) => memory.id !== id)
			);

			onMemoryCountChange?.((count) => Math.max(0, count - 1));

			setSelected(null);
			setContentMode("view");
			setContentValue("");
			setContentDirty(false);
			setEditing(false);
			setCreating(false);
		} catch (err) {
			setError(err.message || "Failed to delete memory.");
		}
	}

	function closeEditor() {
		setEditing(false);
		setCreating(false);
		setError("");
	}


	async function handleMemoryDrop(event, folderId) {
		event.preventDefault();
		const memoryId = event.dataTransfer.getData("text/plain") || draggingMemoryId;
		setDropTargetFolderId("");
		setDraggingMemoryId("");
		if (!memoryId) return;
		const memory = memories.find((item) => item.id === memoryId);
		if (!memory || (memory.folderId || "") === (folderId || "")) return;
		try {
			const updated = await memoryRepository.updateMemory(projectId, memoryId, {
				title: memory.title, description: memory.description || "",
				content: memory.content || "", folderId: folderId || "",
			});
			setMemories((current) => current.map((item) => item.id === updated.id ? updated : item));
			setSelected((current) => current?.id === updated.id ? updated : current);
			setError("");
		} catch (err) { setError(err.message || "Could not move memory."); }
	}

	function renderFolderTree(parentId = "", depth = 0) {
		return folders.filter((folder) => (folder.parentId || "") === (parentId || "")).map((folder) => (
			<div className="memory-folder-tree-node" key={folder.id}>
				<div
					className={`memory-folder-item ${activeFolder === folder.id ? "active" : ""} ${dropTargetFolderId === folder.id ? "memory-folder-drop-target" : ""}`}
					style={{ "--folder-depth": depth }}
					onDragOver={(event) => { if (draggingMemoryId) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropTargetFolderId(folder.id); } }}
					onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTargetFolderId(""); }}
					onDrop={(event) => handleMemoryDrop(event, folder.id)}
				>
					<button className="memory-folder-select" onClick={() => { setActiveFolder(folder.id); setSelected(null); setContentMode("view"); }}>
						<Folder size={17} /><span>{folder.name}</span>
					</button>
					<div className="memory-folder-actions">
						<button className="memory-icon-button" title="Rename folder" onClick={() => renameFolder(folder)}><Pencil size={14} /></button>
						<button className="memory-icon-button" title="Delete folder" onClick={() => deleteFolder(folder)}><Trash2 size={14} /></button>
					</div>
				</div>
				{renderFolderTree(folder.id, depth + 1)}
			</div>
		));
	}

	const showEditor = editing || creating;

	const activeFolderName =
		folders.find((folder) => folder.id === activeFolder)?.name;

	const selectedFolderName =
		folders.find((folder) => folder.id === selected?.folderId)?.name;

	return (
		<div className="page-content memory-page">
			<div className="page-heading">
				<div>
					<h1>{title}</h1>
					<p>{description}</p>
				</div>

				{!showEditor && !selected && (
					<button className="primary-button" onClick={openCreate}>
						<Plus size={17} />
						New Memory
					</button>
				)}
			</div>

			{error && (
				<div className="memory-error" role="alert">
					{error}
				</div>
			)}

			<div className="memory-workspace">
				<aside className="memory-folder-sidebar">
					<div className="memory-folder-heading">
						<h3>Folders</h3>

						<button
							className="memory-icon-button"
							onClick={createFolder}
							title="Create folder"
						>
							<FolderPlus size={18} />
						</button>
					</div>

					<button
						className={`memory-folder-item ${activeFolder === "all" ? "active" : ""}`}
						onClick={() => {
							setActiveFolder("all");
							setSelected(null);
							setContentMode("view");
						}}
					>
						<Brain size={17} />
						<span>All Memories</span>
					</button>

					<button
						className={`memory-folder-item ${activeFolder === "unfiled" ? "active" : ""} ${dropTargetFolderId === "__unfiled" ? "memory-folder-drop-target" : ""}`}
						onClick={() => { setActiveFolder("unfiled"); setSelected(null); setContentMode("view"); }}
						onDragOver={(event) => { if (draggingMemoryId) { event.preventDefault(); setDropTargetFolderId("__unfiled"); } }}
						onDragLeave={() => setDropTargetFolderId("")}
						onDrop={(event) => handleMemoryDrop(event, "")}
					>
						<Folder size={17} /><span>Unfiled</span>
					</button>

					<div className="memory-folder-divider" />

					{renderFolderTree("")}

				</aside>

				<main className="memory-main">
					{loading ? (
						<div className="empty-state">
							<p>Loading memories...</p>
						</div>
					) : showEditor ? (
						<section className="memory-editor">
							<div className="memory-editor-heading">
								<h2>{editing ? "Edit Memory" : "Create Memory"}</h2>

								<button
									className="memory-icon-button"
									onClick={closeEditor}
								>
									<X size={18} />
								</button>
							</div>

							<label htmlFor="memory-title">Title</label>

							<input
								id="memory-title"
								value={form.title}
								onChange={(event) =>
									setForm({ ...form, title: event.target.value })
								}
								placeholder="Give this memory a title"
							/>

							<label htmlFor="memory-description">
								Description
							</label>

							<textarea
								id="memory-description"
								value={form.description}
								onChange={(event) =>
									setForm({
										...form,
										description: event.target.value,
									})
								}
								placeholder="Write a short description..."
								rows={3}
							/>

							{editing && metadata && (
								<div className="memory-metadata">
									<h3>Metadata</h3>

									<div>
										<span>ID</span>
										<code>{metadata.id}</code>
									</div>

									<div>
										<span>Project ID</span>
										<code>{metadata.projectId}</code>
									</div>

									<div>
										<span>Folder ID</span>
										<code>{metadata.folderId || "Unfiled"}</code>
									</div>

									<div>
										<span>Created At</span>
										<code>{metadata.createdAt}</code>
									</div>

									<div>
										<span>Updated At</span>
										<code>{metadata.updatedAt}</code>
									</div>
								</div>
							)}

							<div className="memory-editor-actions">
								<button
									className="secondary-button"
									onClick={closeEditor}
								>
									Cancel
								</button>

								<button
									className="primary-button"
									onClick={saveMemory}
									disabled={!form.title.trim()}
								>
									Save Memory
								</button>
							</div>
						</section>
					) : selected ? (
						<section className="memory-detail">

							<div className="memory-detail-heading">
								<div className="memory-detail-info">
									<div className="memory-detail-title-row">
										<h2>{selected.title}</h2>

										<div className="memory-detail-actions">
											<button
												className="memory-icon-button"
												onClick={() => openEdit(selected)}
												title="Edit memory details"
												aria-label="Edit memory details"
											>
												<Pencil size={17} />
											</button>

											<button
												className="memory-icon-button"
												onClick={closeMemory}
												title="Close memory"
												aria-label="Close memory"
											>
												<X size={20} />
											</button>
										</div>
									</div>

									<div className="memory-detail-folder">
										<Folder size={15} />
										<span>{selectedFolderName || "Unfiled"}</span>
									</div>

									{selected.description && (
										<p className="memory-detail-description">
											{selected.description}
										</p>
									)}
								</div>
							</div>

							<div className="memory-content-section">
								<div className="memory-content-heading">
									<h3>Content</h3>

									<div className="memory-content-actions">
										{contentMode === "view" ? (
											<>
												<button
													className="memory-icon-button"
													onClick={copyContent}
													title="Copy content"
													aria-label="Copy content"
												>
													<Copy size={17} />
												</button>

												<button
													className="secondary-button"
													onClick={editContent}
												>
													<Pencil size={16} />
													Edit
												</button>
											</>
										) : (
											<>
												<button
													className="secondary-button"
													onClick={cancelContentEdit}
												>
													Cancel
												</button>

												<button
													className="primary-button"
													onClick={saveContent}
													disabled={!contentDirty}
												>
													<Save size={16} />
													Save
												</button>
											</>
										)}
									</div>
								</div>

								<div className="memory-content-editor">
									<StorageEditor
										content={
											contentMode === "view"
												? selected.content || ""
												: contentValue
										}
										editable={contentMode === "edit"}
										onChange={(content) => {
											setContentValue(content);
											setContentDirty(
												content !== (selected.content || "")
											);
										}}
									/>
								</div>
							</div>
						</section>
					) : (
						<>
							<div className="memory-toolbar">
								<div className="memory-search">
									<Search size={17} />

									<input
										value={search}
										onChange={(event) => setSearch(event.target.value)}
										placeholder="Search memories..."
									/>
								</div>

								<span className="memory-count">
									{filteredMemories.length} memories
								</span>
							</div>

							<h2 className="memory-current-folder">
								{activeFolder === "all"
									? "All Memories"
									: activeFolder === "unfiled"
										? "Unfiled"
										: activeFolderName}
							</h2>

							{filteredMemories.length > 0 ? (
								<div className="memory-list">
									{filteredMemories.map((memory) => (
										<div
											className={`memory-card-wrapper ${draggingMemoryId === memory.id ? "memory-dragging" : ""}`}
											key={memory.id}
											draggable
											onDragStart={(event) => { setDraggingMemoryId(memory.id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", memory.id); }}
											onDragEnd={() => { setDraggingMemoryId(""); setDropTargetFolderId(""); }}
										>
											<button
												className="memory-card"
												onClick={() => openMemory(memory)}
											>
												<div className="memory-card-icon">
													<Brain size={19} />
												</div>

												<div className="memory-card-content">
													<h3>{memory.title}</h3>

													<p>
														{memory.description || ""}
													</p>

													<span>
														Updated{" "}
														{new Date(
															memory.updatedAt
														).toLocaleDateString()}
													</span>
												</div>
											</button>

											<div className="memory-card-actions">
												<button
													className="memory-icon-button"
													title="Edit memory"
													onClick={() => openEdit(memory)}
												>
													<Pencil size={15} />
												</button>

												<button
													className="memory-icon-button"
													title="Delete memory"
													onClick={() => deleteMemory(memory.id)}
												>
													<Trash2 size={15} />
												</button>
											</div>
										</div>
									))}
								</div>
							) : (
								<div className="empty-state">
									<div className="empty-icon">
										<Brain size={26} />
									</div>

									<h2>
										{search
											? "No matching memories"
											: "No memories here yet"}
									</h2>

									<p>
										{search
											? "Try another search term."
											: "Create a memory or move one here to get started."}
									</p>

									{!search && (
										<button
											className="primary-button"
											onClick={openCreate}
										>
											<Plus size={17} />
											Create Memory
										</button>
									)}
								</div>
							)}
						</>
					)}
				</main>
			</div>
		</div>
	);
}

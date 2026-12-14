
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Brain,
  Folder,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { memoryRepository } from "./storage/memoryRepository";

export default function MemoryPage({
  title = "Project Memory",
  description = "Manage memories in this project.",
  projectId,
}) {
  const [memories, setMemories] = useState([]);
  const [folders, setFolders] = useState([]);
  const [activeFolder, setActiveFolder] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    title: "",
    content: "",
    folderId: "",
  });

  useEffect(() => {
    let cancelled = false;

    async function loadData() {
        setLoading(true);
        setError("");
        setSelected(null);
        setEditing(false);
        setCreating(false);
        setActiveFolder("all");

        try {
        const [loadedFolders, loadedMemories] = await Promise.all([
            memoryRepository.getAllFolders(projectId),
            memoryRepository.getAllMemories(projectId),
        ]);

        if (!cancelled) {
            setFolders(loadedFolders);
            setMemories(loadedMemories);
        }
        } catch (err) {
        if (!cancelled) {
            setError(err.message || "Failed to load memory data.");
        }
        } finally {
        if (!cancelled) {
            setLoading(false);
        }
        }
    }

    if (projectId) {
        loadData();
    } else {
        setFolders([]);
        setMemories([]);
        setLoading(false);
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
        memory.title.toLowerCase().includes(query) ||
        memory.content.toLowerCase().includes(query);

      return matchesFolder && matchesSearch;
    });
  }, [memories, search, activeFolder]);

  async function createFolder() {
    const name = window.prompt("Enter folder name:");
    if (!name?.trim()) return;

    try {
      setError("");
      const folder = await memoryRepository.createFolder(name);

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
      `Delete "${folder.name}"? Memories inside will be moved to Unfiled.`
    );

    if (!confirmed) return;

    try {
      setError("");
      await memoryRepository.deleteFolder(folder.id);

      setFolders((current) =>
        current.filter((item) => item.id !== folder.id)
      );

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
      content: "",
      folderId:
        activeFolder === "all" || activeFolder === "unfiled"
          ? ""
          : activeFolder,
    });

    setSelected(null);
    setEditing(false);
    setCreating(true);
    setError("");
  }

  function openEdit(memory) {
    setForm({
      title: memory.title,
      content: memory.content,
      folderId: memory.folderId || "",
    });

    setSelected(memory);
    setCreating(false);
    setEditing(true);
    setError("");
  }

  async function saveMemory() {
    if (!form.title.trim()) return;

    try {
      setError("");

      if (editing && selected) {
        const updated = await memoryRepository.updateMemory(
          selected.id,
          form
        );

        setMemories((current) =>
          current.map((memory) =>
            memory.id === selected.id ? updated : memory
          )
        );

        setSelected(updated);
      } else {
        const created = await memoryRepository.createMemory(form);

        setMemories((current) => [created, ...current]);
        setSelected(created);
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
      await memoryRepository.deleteMemory(id);

      setMemories((current) =>
        current.filter((memory) => memory.id !== id)
      );

      setSelected(null);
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

  const showEditor = editing || creating;

  const activeFolderName =
    folders.find((folder) => folder.id === activeFolder)?.name;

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
            }}
          >
            <Brain size={17} />
            <span>All Memories</span>
          </button>

          <button
            className={`memory-folder-item ${activeFolder === "unfiled" ? "active" : ""}`}
            onClick={() => {
              setActiveFolder("unfiled");
              setSelected(null);
            }}
          >
            <Folder size={17} />
            <span>Unfiled</span>
          </button>

          <div className="memory-folder-divider" />

          {folders.map((folder) => (
            <div
              className={`memory-folder-item ${activeFolder === folder.id ? "active" : ""}`}
              key={folder.id}
            >
              <button
                className="memory-folder-select"
                onClick={() => {
                  setActiveFolder(folder.id);
                  setSelected(null);
                }}
              >
                <Folder size={17} />
                <span>{folder.name}</span>
              </button>

              <div className="memory-folder-actions">
                <button
                  className="memory-icon-button"
                  title="Rename folder"
                  onClick={() => renameFolder(folder)}
                >
                  <Pencil size={14} />
                </button>

                <button
                  className="memory-icon-button"
                  title="Delete folder"
                  onClick={() => deleteFolder(folder)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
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
                <button className="memory-icon-button" onClick={closeEditor}>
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

              <label htmlFor="memory-folder">Folder</label>
              <select
                id="memory-folder"
                value={form.folderId}
                onChange={(event) =>
                  setForm({ ...form, folderId: event.target.value })
                }
              >
                <option value="">Unfiled</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>

              <label htmlFor="memory-content">Content</label>
              <textarea
                id="memory-content"
                value={form.content}
                onChange={(event) =>
                  setForm({ ...form, content: event.target.value })
                }
                placeholder="Write something to remember..."
                rows={7}
              />

              <div className="memory-editor-actions">
                <button className="secondary-button" onClick={closeEditor}>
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
              <button
                className="memory-back-button"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft size={17} />
                Back to memories
              </button>

              <div className="memory-detail-heading">
                <div>
                  <h2>{selected.title}</h2>
                  <p>
                    {folders.find(
                      (folder) => folder.id === selected.folderId
                    )?.name || "Unfiled"}
                    {" · "}
                    Last updated{" "}
                    {new Date(selected.updatedAt).toLocaleString()}
                  </p>
                </div>

                <div className="memory-detail-actions">
                  <button
                    className="secondary-button"
                    onClick={() => openEdit(selected)}
                  >
                    <Pencil size={16} />
                    Edit
                  </button>

                  <button
                    className="danger-button"
                    onClick={() => deleteMemory(selected.id)}
                  >
                    <Trash2 size={16} />
                    Delete
                  </button>
                </div>
              </div>

              <div className="memory-content">
                {selected.content}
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
                    <button
                      className="memory-card"
                      key={memory.id}
                      onClick={() => setSelected(memory)}
                    >
                      <div className="memory-card-icon">
                        <Brain size={19} />
                      </div>

                      <div className="memory-card-content">
                        <h3>{memory.title}</h3>
                        <p>{memory.content}</p>
                        <span>
                          Updated{" "}
                          {new Date(memory.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                    </button>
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
                    <button className="primary-button" onClick={openCreate}>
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

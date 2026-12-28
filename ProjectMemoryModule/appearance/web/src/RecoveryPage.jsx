
import { useCallback, useEffect, useState } from "react";
import {
	Archive,
	Folder,
	Brain,
	RotateCcw,
	RefreshCw,
} from "lucide-react";
import { recoveryRepository } from "../../../storage/web/recoveryRepository";

export default function RecoveryPage({ onProjectRestored }) {
	const [archives, setArchives] = useState([]);
	const [loading, setLoading] = useState(true);
	const [restoringId, setRestoringId] = useState("");
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");

	const loadArchives = useCallback(async () => {
		try {
			const result = await recoveryRepository.getDeletedProjects();
			setError("");
			setArchives(result);
		} catch (err) {
			setError(err.message || "Failed to load deleted projects.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		let active = true;
		Promise.resolve().then(() => {
			if (active) return loadArchives();
			return undefined;
		});
		return () => { active = false; };
	}, [loadArchives]);

	async function restoreProject(archive) {
		const confirmed = window.confirm(
			`Restore "${archive.project.name}" with ${archive.folders.length} folders and ${archive.memories.length} memories?`
		);

		if (!confirmed) return;

		setRestoringId(archive.projectId);
		setError("");
		setSuccess("");

		try {
			const result = await recoveryRepository.restoreProject(
				archive.projectId
			);

			setArchives((current) =>
				current.filter(
					(item) => item.projectId !== archive.projectId
				)
			);

			onProjectRestored?.(result);

			setSuccess(
				`"${result.project.name}" was successfully restored.`
			);
		} catch (err) {
			setError(err.message || "Failed to restore project.");
		} finally {
			setRestoringId("");
		}
	}

	return (
		<div className="page-content">
			<div className="page-heading">
				<div>
					<p className="eyebrow">WORKSPACE RECOVERY</p>
					<h1>Recovery</h1>
					<p className="muted">
						Restore deleted projects and their contents.
					</p>
				</div>

				<button
					className="secondary-button"
					onClick={loadArchives}
					disabled={loading}
				>
					<RefreshCw size={16} />
					Refresh
				</button>
			</div>

			{error && (
				<div className="memory-error" role="alert">
					{error}
				</div>
			)}

			{success && (
				<div className="recovery-success" role="status">
					{success}
				</div>
			)}

			<section className="content-section recovery-section">
				<div className="section-heading">
					<div>
						<h2>Deleted Projects</h2>
						<p className="muted">
							{archives.length} recoverable projects
						</p>
					</div>
				</div>

				{loading ? (
					<div className="empty-state">
						<p>Loading recovery data...</p>
					</div>
				) : archives.length === 0 ? (
					<div className="empty-state">
						<div className="empty-icon">
							<Archive size={26} />
						</div>
						<h2>No deleted projects</h2>
						<p>
							Projects you delete will appear here and can be restored.
						</p>
					</div>
				) : (
					<div className="recovery-list">
						{archives.map((archive) => (
							<article
								className="recovery-card"
								key={archive.projectId}
							>
								<div className="recovery-card-main">
									<div className="recovery-project-icon">
										<Folder size={21} />
									</div>

									<div className="recovery-project-info">
										<h3>{archive.project.name}</h3>

										<p>
											{archive.project.description ||
												"No project description"}
										</p>

										<span>
											Deleted{" "}
											{new Date(
												archive.deletedAt
											).toLocaleString()}
										</span>
									</div>
								</div>

								<div className="recovery-card-footer">
									<div className="recovery-stats">
										<span>
											<Folder size={15} />
											{archive.folders.length} folders
										</span>

										<span>
											<Brain size={15} />
											{archive.memories.length} memories
										</span>
									</div>

									<button
										className="primary-button"
										onClick={() => restoreProject(archive)}
										disabled={Boolean(restoringId)}
									>
										<RotateCcw size={16} />
										{restoringId === archive.projectId
											? "Restoring..."
											: "Restore"}
									</button>
								</div>
							</article>
						))}
					</div>
				)}
			</section>
		</div>
	);
}

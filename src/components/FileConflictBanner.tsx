import { useAppState } from "../state/appStore";

export function FileConflictBanner() {
  const { fileConflict, resolveFileConflict } = useAppState();
  if (!fileConflict) return null;

  const label =
    fileConflict.kind === "Removed"
      ? `"${fileConflict.name}" was removed or renamed on disk.`
      : `"${fileConflict.name}" changed on disk while you have unsaved edits.`;

  return (
    <div className="file-conflict-banner" role="status">
      <div className="file-conflict-banner__copy">
        <strong>External change</strong>
        <span>{label}</span>
      </div>
      <div className="file-conflict-banner__actions">
        <button
          type="button"
          className="rh-btn rh-btn--ghost"
          onClick={() => void resolveFileConflict("keep")}
        >
          {fileConflict.kind === "Removed" ? "Keep editing" : "Keep my changes"}
        </button>
        <button
          type="button"
          className="rh-btn rh-btn--primary"
          onClick={() => void resolveFileConflict("reload")}
        >
          {fileConflict.kind === "Removed" ? "Close tab" : "Reload from disk"}
        </button>
      </div>
    </div>
  );
}

import { useState } from "react";
import rmdMonogramUrl from "../assets/rmd-monogram.svg";
import { flattenWorkspaceFiles } from "../data/sampleWorkspace";
import { useAppState } from "../state/appStore";
import { NON_MARKDOWN_DROP_MESSAGE, isMarkdownFileName } from "../lib/files";

function formatRecentAge(openedAt: number): string {
  const minutes = Math.max(1, Math.round((Date.now() - openedAt) / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export function WelcomeScreen() {
  const {
    files,
    openWorkspaceFile,
    openLocalFilePicker,
    openFolderPicker,
    openDroppedFile,
    recentFiles,
    openRecentFile,
    launchNotice,
    clearLaunchNotice,
  } = useAppState();
  const [dragOver, setDragOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  const fallbackRecent = flattenWorkspaceFiles(files).slice(0, 3);
  const recentRows =
    recentFiles.length > 0
      ? recentFiles.slice(0, 3).map((entry) => ({
          id: entry.path,
          name: entry.name,
          displayPath: entry.displayPath,
          age: formatRecentAge(entry.openedAt),
          onClick: () => void openRecentFile(entry),
        }))
      : fallbackRecent.map((file) => ({
          id: file.id,
          name: file.name,
          displayPath: file.displayPath,
          age: file.updatedAgo ?? "2h",
          onClick: () => openWorkspaceFile(file),
        }));

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    // #244: match the native drop filter in every runtime.
    if (!isMarkdownFileName(file.name)) {
      setDropError(NON_MARKDOWN_DROP_MESSAGE);
      window.setTimeout(() => setDropError(null), 4000);
      return;
    }
    setDropError(null);
    const text = await file.text();
    openDroppedFile(file.name, text);
  };

  return (
    <div
      className={`welcome-canvas ${dragOver ? "welcome-canvas--dragover" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <img src={rmdMonogramUrl} alt="RMD" className="welcome-monogram" />
      <p className="welcome-subtitle">Markdown, designed.</p>

      {launchNotice && (
        <p className="welcome-drop-hint" role="alert" onClick={clearLaunchNotice}>
          {launchNotice}
        </p>
      )}
      {dropError && (
        <p className="welcome-drop-hint" role="alert" onClick={() => setDropError(null)}>
          {dropError}
        </p>
      )}

      <div className="welcome-cta-row">
        <button
          type="button"
          className="rh-btn rh-btn--primary welcome-cta-btn"
          onClick={openLocalFilePicker}
        >
          Open File
        </button>
        <button
          type="button"
          className="rh-btn rh-btn--ghost welcome-cta-btn"
          onClick={() => void openFolderPicker()}
        >
          Open Folder
        </button>
      </div>

      <p className="welcome-drop-hint">or drop a .md file anywhere in this window</p>

      <div className="welcome-recent-card">
        <p className="welcome-recent-label">RECENT FILES</p>
        {recentRows.map((file) => (
          <button
            key={file.id}
            type="button"
            className="welcome-recent-row"
            onClick={file.onClick}
          >
            <span className="welcome-recent-dot" />
            <span className="welcome-recent-name">
              <span dir="auto" className="bidi-isolate">{file.name}</span>
            </span>
            <span className="welcome-recent-path">{file.displayPath}</span>
            <span className="welcome-recent-age">{file.age}</span>
          </button>
        ))}
      </div>

      <div className="welcome-pills">
        <span className="welcome-pill">GitHub-faithful preview</span>
        <span className="welcome-pill">Code, Write, Split, and Read</span>
        <span className="welcome-pill">Private · offline · local files only</span>
      </div>
    </div>
  );
}

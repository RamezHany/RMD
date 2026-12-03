import { useEffect, useState } from "react";
import rmdMarkUrl from "../assets/rmd-mark.svg";
import { renderMarkdown } from "../lib/bridge";
import { useAppState } from "../state/appStore";
import { MarkdownPreview } from "../components/MarkdownPreview";

export function QuickLookModal() {
  const {
    quickLookFile,
    closeQuickLook,
    openWorkspaceFile,
    setScreen,
    setEditorMode,
  } = useAppState();

  const [viewMode, setViewMode] = useState<"read" | "code">("read");
  const [html, setHtml] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!quickLookFile) return;
    let cancelled = false;
    renderMarkdown(quickLookFile.content, quickLookFile.path).then((res) => {
      if (!cancelled) setHtml(res.html);
    });
    return () => {
      cancelled = true;
    };
  }, [quickLookFile]);

  const handleOpenInEditor = () => {
    if (!quickLookFile) return;
    openWorkspaceFile({
      id: quickLookFile.id,
      name: quickLookFile.name,
      path: quickLookFile.path,
      displayPath: quickLookFile.displayPath,
      content: quickLookFile.content,
      updatedAgo: quickLookFile.updatedAgo,
    });
    setEditorMode("split");
    setScreen("editor");
    closeQuickLook();
  };

  useEffect(() => {
    if (!quickLookFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeQuickLook();
      } else if (e.key === "Enter") {
        e.preventDefault();
        handleOpenInEditor();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [quickLookFile]);

  if (!quickLookFile) {
    return null;
  }

  const lineCount = quickLookFile.content.split(/\r?\n/).length;
  const kbSize = (new Blob([quickLookFile.content]).size / 1024).toFixed(1);
  const displayFullPath = `${quickLookFile.displayPath}\\${quickLookFile.name}`.replace(/\//g, "\\");

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(displayFullPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    /* TODO(issue): Spawn dedicated frameless Quick Look Tauri window on Windows Explorer Spacebar hook */
    <div
      className="quicklook-backdrop"
      onClick={closeQuickLook}
      role="dialog"
      aria-modal="true"
      aria-label={`Quick Look: ${quickLookFile.name}`}
    >
      <div className="quicklook-modal" onClick={(e) => e.stopPropagation()}>
        <header className="quicklook-header">
          <div className="quicklook-title-group">
            <img src={rmdMarkUrl} alt="RMD" className="quicklook-mark" />
            <div>
              <div className="quicklook-filename">{quickLookFile.name}</div>
              <div className="quicklook-filepath">{displayFullPath}</div>
            </div>
          </div>

          <div className="quicklook-actions">
            <button
              type="button"
              className="quicklook-open-btn"
              onClick={handleOpenInEditor}
            >
              Open in Editor
            </button>
            <button
              type="button"
              className="quicklook-copy-btn"
              onClick={handleCopyPath}
            >
              {copied ? "Copied" : "Copy path"}
            </button>
            <button
              type="button"
              className="quicklook-close-btn"
              onClick={closeQuickLook}
              aria-label="Close Quick Look"
            >
              ✕
            </button>
          </div>
        </header>

        <div className="quicklook-body">
          {viewMode === "read" ? (
            <MarkdownPreview html={html} variant="quicklook" />
          ) : (
            <pre className="quicklook-code-view">{quickLookFile.content}</pre>
          )}
        </div>

        <footer className="quicklook-footer">
          <span className="quicklook-stats">
            {lineCount} lines · {kbSize} KB · Modified {quickLookFile.updatedAgo}
          </span>

          <div className="quicklook-toggle" role="group" aria-label="Quick Look view mode">
            <button
              type="button"
              className={`quicklook-toggle-btn ${
                viewMode === "read" ? "quicklook-toggle-btn--active" : ""
              }`}
              onClick={() => setViewMode("read")}
            >
              Read
            </button>
            <button
              type="button"
              className={`quicklook-toggle-btn ${
                viewMode === "code" ? "quicklook-toggle-btn--active" : ""
              }`}
              onClick={() => setViewMode("code")}
            >
              Code
            </button>
          </div>

          <div className="quicklook-hints">
            <span>Space — Quick Look</span>
            <span>Esc — Close</span>
            <span>↵ — Edit</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

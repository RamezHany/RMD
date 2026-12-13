import { WorkspaceFileNode } from "../data/sampleWorkspace";
import { HeadingItem } from "../lib/bridge";
import { eventMatchesShortcut } from "../lib/shortcuts";
import { useAppState } from "../state/appStore";

interface SidebarProps {
  onSelectHeading: (heading: HeadingItem) => void;
}

export function Sidebar({ onSelectHeading }: SidebarProps) {
  const {
    editorMode,
    setEditorMode,
    files,
    expandedDirs,
    toggleDir,
    activeTabId,
    openWorkspaceFile,
    openQuickLook,
    headings,
    activeHeadingId,
    setActiveHeadingId,
    readingProgress,
    wordCount,
    settings,
    toggleSidebar,
  } = useAppState();

  const isReadMode = editorMode === "read";
  const minutesRead = Math.max(1, Math.ceil(wordCount / 200));
  const quickLookChord = settings.shortcuts.quickLook || "Ctrl+Space";

  const renderTreeNodes = (nodes: WorkspaceFileNode[], nested = false) =>
    nodes.map((node) => {
      if (node.isDir) {
        const expanded = !!expandedDirs[node.id];
        return (
          <div key={node.id}>
            <button
              type="button"
              className={`file-row ${nested ? "file-row--nested" : ""}`}
              onClick={() => toggleDir(node.id)}
            >
              <span>
                {expanded ? "▾" : "▸"}{" "}
                <span dir="auto" className="bidi-isolate">
                  {node.name}
                </span>
              </span>
            </button>
            {expanded && node.children && renderTreeNodes(node.children, true)}
          </div>
        );
      }

      const isActive = node.id === activeTabId;
      return (
        <button
          key={node.id}
          type="button"
          className={`file-row ${nested ? "file-row--nested" : ""} ${
            isActive ? "file-row--active" : ""
          }`}
          onClick={() => openWorkspaceFile(node)}
          onKeyDown={(e) => {
            if (eventMatchesShortcut(e.nativeEvent, quickLookChord)) {
              e.preventDefault();
              openQuickLook(node);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              openWorkspaceFile(node);
            }
          }}
          title={`Click or Enter to open · ${quickLookChord} for Quick Look`}
        >
          <span dir="auto" className="bidi-isolate">
            {node.name}
          </span>
        </button>
      );
    });

  return (
    <aside className={`sidebar ${isReadMode ? "sidebar--read" : ""}`}>
      <div className="sidebar-header">
        <span className="sidebar-section-label sidebar-section-label--header">
          {isReadMode ? "OUTLINE" : "FILES"}
        </span>
        <button
          type="button"
          className="sidebar-close-btn"
          aria-label="Close sidebar"
          title="Close sidebar (Ctrl+B)"
          onClick={toggleSidebar}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
        </button>
      </div>

      {!isReadMode && <div className="file-tree">{renderTreeNodes(files)}</div>}

      {!isReadMode && (
        <div className="sidebar-section-label sidebar-section-label--spaced">OUTLINE</div>
      )}
      <div className="toc-list">
        {headings.length === 0 ? (
          <div className="toc-item" style={{ color: "var(--text-faint)" }}>
            No headings yet
          </div>
        ) : (
          headings.map((h) => {
            const indentClass =
              h.level >= 3
                ? "toc-item--indent-3"
                : h.level === 2
                ? "toc-item--indent-2"
                : "";
            const isActive = activeHeadingId === h.id;
            return (
              <button
                key={`${h.id}-${h.line}`}
                type="button"
                className={`toc-item ${indentClass} ${
                  isActive ? "toc-item--active" : ""
                }`}
                onClick={() => {
                  setActiveHeadingId(h.id);
                  onSelectHeading(h);
                }}
              >
                <span dir="auto" className="bidi-isolate">
                  {h.text}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="sidebar-spacer" />

      {editorMode === "code" && (
        <button
          type="button"
          className="sidebar-hint-card"
          onClick={() => setEditorMode("split")}
        >
          <p className="sidebar-hint-title">Code mode</p>
          <p className="sidebar-hint-body">
            Raw Markdown, full width.
            <br />
            Switch to Split for live preview.
          </p>
        </button>
      )}

      {isReadMode && (
        <div className="reading-progress-box">
          <div className="sidebar-section-label" style={{ padding: 0 }}>
            READING PROGRESS
          </div>
          <div className="reading-progress-track">
            <div
              className="reading-progress-fill"
              style={{ width: `${Math.max(4, Math.min(100, readingProgress))}%` }}
            />
          </div>
          <div className="reading-progress-meta">
            {readingProgress}% · {minutesRead} min read
          </div>
        </div>
      )}
    </aside>
  );
}

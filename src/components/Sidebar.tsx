import { WorkspaceFileNode } from "../data/sampleWorkspace";
import { HeadingItem } from "../lib/bridge";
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
  } = useAppState();

  const isReadMode = editorMode === "read";
  const minutesRead = Math.max(1, Math.ceil(wordCount / 200));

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
              <span>{expanded ? "▾" : "▸"} {node.name}</span>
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
            const ql = settings.shortcuts.quickLook || "Space";
            const isQuickLook =
              (ql.toLowerCase() === "space" && e.code === "Space") ||
              e.key.toLowerCase() === ql.toLowerCase();
            if (isQuickLook) {
              e.preventDefault();
              openQuickLook(node);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              openWorkspaceFile(node);
            }
          }}
          title={`Click or Enter to open · ${settings.shortcuts.quickLook || "Space"} for Quick Look`}
        >
          <span>{node.name}</span>
        </button>
      );
    });

  return (
    <aside className={`sidebar ${isReadMode ? "sidebar--read" : ""}`}>
      {!isReadMode && (
        <>
          <div className="sidebar-section-label">FILES</div>
          <div className="file-tree">{renderTreeNodes(files)}</div>
        </>
      )}

      <div
        className={`sidebar-section-label ${
          !isReadMode ? "sidebar-section-label--spaced" : ""
        }`}
      >
        OUTLINE
      </div>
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
                {h.text}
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

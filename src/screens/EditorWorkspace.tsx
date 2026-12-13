import { useRef, useState } from "react";
import { HeadingItem } from "../lib/bridge";
import { useAppState } from "../state/appStore";
import { CodeEditor, CodeEditorHandle } from "../components/CodeEditor";
import { FileConflictBanner } from "../components/FileConflictBanner";
import { MarkdownPreview, MarkdownPreviewHandle } from "../components/MarkdownPreview";
import { Sidebar } from "../components/Sidebar";
import { SidebarOpenTab } from "../components/SidebarOpenTab";
import { WriteModeEditor, type WriteModeEditorHandle } from "../components/WriteModeEditor";

export function EditorWorkspace() {
  const {
    editorMode,
    activeTab,
    updateActiveContent,
    renderedHtml,
    settings,
    setCursor,
    wordCount,
    setReadingProgress,
    previewTruncated,
    previewRenderedLines,
    previewTotalLines,
    previewLoading,
    showMorePreview,
  } = useAppState();

  const codeEditorRef = useRef<CodeEditorHandle>(null);
  const previewRef = useRef<MarkdownPreviewHandle>(null);
  const writeEditorRef = useRef<WriteModeEditorHandle>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);

  const [splitRatio, setSplitRatio] = useState(0.56);
  const [draggingSplit, setDraggingSplit] = useState(false);

  const handleSelectHeading = (heading: HeadingItem) => {
    codeEditorRef.current?.jumpToLine(heading.line);
    previewRef.current?.scrollToHeading(heading.id);
    writeEditorRef.current?.scrollToHeading(heading);
  };

  const sidebar = settings.sidebarOpen ? (
    <Sidebar onSelectHeading={handleSelectHeading} />
  ) : (
    <SidebarOpenTab />
  );

  const startResize = () => {
    setDraggingSplit(true);
    const onMove = (e: MouseEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const next = (e.clientX - rect.left) / rect.width;
      setSplitRatio(Math.max(0.28, Math.min(0.75, next)));
    };
    const onUp = () => {
      setDraggingSplit(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (editorMode === "write") {
    return (
      <div className="editor-workspace" id="editor-workspace-panel">
        <FileConflictBanner />
        <WriteModeEditor ref={writeEditorRef} onSelectHeading={handleSelectHeading} />
      </div>
    );
  }

  const minutesRead = Math.max(1, Math.ceil(wordCount / 200));
  const docName = activeTab?.name.replace(/\.md$/i, "") ?? "README";
  const showCode = editorMode === "code" || editorMode === "split";
  const showPreview = editorMode === "split" || editorMode === "read";
  const isRead = editorMode === "read";
  const isSplit = editorMode === "split";

  return (
    <div className="editor-workspace" id="editor-workspace-panel">
      <FileConflictBanner />
      <div className="editor-main">
        {sidebar}
        <div
          className={isRead ? "read-canvas" : "split-container"}
          ref={splitContainerRef}
          style={isRead ? undefined : { display: "flex" }}
        >
          <div
            className={isSplit ? "split-editor-pane" : undefined}
            style={{
              display: showCode ? undefined : "none",
              width: isSplit ? `${splitRatio * 100}%` : isRead ? undefined : "100%",
              minWidth: 0,
              flex: isSplit ? undefined : showCode && !isSplit ? 1 : undefined,
            }}
          >
            <CodeEditor
              key={activeTab?.id ?? "none"}
              ref={codeEditorRef}
              value={activeTab?.content ?? ""}
              fontSize={settings.editorFontSize}
              tabSize={settings.tabSize}
              wordWrap={settings.wordWrap}
              showLineNumbers={settings.lineNumbers}
              onChange={updateActiveContent}
              onCursorChange={setCursor}
              onScroll={
                isSplit ? (ratio) => previewRef.current?.setScrollRatio(ratio) : undefined
              }
            />
          </div>

          {isSplit && (
            <div
              className={`split-resizer ${draggingSplit ? "split-resizer--dragging" : ""}`}
              onMouseDown={startResize}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize editor and preview panes"
              aria-valuemin={28}
              aria-valuemax={75}
              aria-valuenow={Math.round(splitRatio * 100)}
              tabIndex={0}
              onKeyDown={(e) => {
                // #191: 2% per arrow key, clamped to the drag limits.
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const delta = e.key === "ArrowRight" ? 0.02 : -0.02;
                setSplitRatio((prev) => Math.max(0.28, Math.min(0.75, prev + delta)));
              }}
            />
          )}

          <div
            className={isSplit ? "split-preview-pane" : undefined}
            style={{
              display: showPreview ? undefined : "none",
              flex: showPreview && !isSplit ? 1 : undefined,
              minWidth: 0,
              minHeight: 0,
            }}
          >
            {isSplit && (
              <div className="preview-header">
                <span className="preview-header-label">PREVIEW</span>
                <span className="preview-header-style">GitHub style</span>
              </div>
            )}
            <MarkdownPreview
              ref={previewRef}
              html={renderedHtml}
              variant={isRead ? "read" : "split"}
              metaLine={
                isRead ? [docName, `${minutesRead} min read`, "Updated today"] : undefined
              }
              onScrollProgress={isRead ? setReadingProgress : undefined}
              truncated={previewTruncated}
              renderedLines={previewRenderedLines}
              totalLines={previewTotalLines}
              onShowMore={showMorePreview}
              loading={previewLoading}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

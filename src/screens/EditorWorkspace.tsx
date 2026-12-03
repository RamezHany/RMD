import { useRef, useState } from "react";
import { HeadingItem } from "../lib/bridge";
import { useAppState } from "../state/appStore";
import { CodeEditor, CodeEditorHandle } from "../components/CodeEditor";
import { FileConflictBanner } from "../components/FileConflictBanner";
import { MarkdownPreview, MarkdownPreviewHandle } from "../components/MarkdownPreview";
import { Sidebar } from "../components/Sidebar";
import { WriteModeEditor } from "../components/WriteModeEditor";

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
    showMorePreview,
  } = useAppState();

  const codeEditorRef = useRef<CodeEditorHandle>(null);
  const previewRef = useRef<MarkdownPreviewHandle>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);

  const [splitRatio, setSplitRatio] = useState(0.56);
  const [draggingSplit, setDraggingSplit] = useState(false);

  const handleSelectHeading = (heading: HeadingItem) => {
    codeEditorRef.current?.jumpToLine(heading.line);
    previewRef.current?.scrollToHeading(heading.id);
  };

  const sidebar = settings.sidebarOpen ? (
    <Sidebar onSelectHeading={handleSelectHeading} />
  ) : null;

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
      <div className="editor-workspace">
        <FileConflictBanner />
        <WriteModeEditor onSelectHeading={handleSelectHeading} />
      </div>
    );
  }

  const minutesRead = Math.max(1, Math.ceil(wordCount / 200));
  const docName = activeTab?.name.replace(/\.md$/i, "") ?? "README";

  if (editorMode === "read") {
    return (
      <div className="editor-workspace">
        <FileConflictBanner />
        <div className="editor-main">
          {sidebar}
          <div className="read-canvas">
            <MarkdownPreview
              ref={previewRef}
              html={renderedHtml}
              variant="read"
              metaLine={[docName, `${minutesRead} min read`, "Updated today"]}
              onScrollProgress={setReadingProgress}
              truncated={previewTruncated}
              renderedLines={previewRenderedLines}
              totalLines={previewTotalLines}
              onShowMore={showMorePreview}
            />
          </div>
        </div>
      </div>
    );
  }

  if (editorMode === "code") {
    return (
      <div className="editor-workspace">
        <FileConflictBanner />
        <div className="editor-main">
          {sidebar}
          <CodeEditor
            ref={codeEditorRef}
            value={activeTab?.content ?? ""}
            fontSize={settings.editorFontSize}
            tabSize={settings.tabSize}
            wordWrap={settings.wordWrap}
            showLineNumbers={settings.lineNumbers}
            onChange={updateActiveContent}
            onCursorChange={setCursor}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="editor-workspace">
      <FileConflictBanner />
      <div className="editor-main">
        {sidebar}
        <div className="split-container" ref={splitContainerRef}>
          <div className="split-editor-pane" style={{ width: `${splitRatio * 100}%` }}>
            <CodeEditor
              ref={codeEditorRef}
              value={activeTab?.content ?? ""}
              fontSize={settings.editorFontSize}
              tabSize={settings.tabSize}
              wordWrap={settings.wordWrap}
              showLineNumbers={settings.lineNumbers}
              onChange={updateActiveContent}
              onCursorChange={setCursor}
              onScroll={(ratio) => previewRef.current?.setScrollRatio(ratio)}
            />
          </div>
          <div
            className={`split-resizer ${draggingSplit ? "split-resizer--dragging" : ""}`}
            onMouseDown={startResize}
            role="separator"
            aria-orientation="vertical"
          />
          <div className="split-preview-pane">
            <div className="preview-header">
              <span className="preview-header-label">PREVIEW</span>
              <span className="preview-header-style">GitHub style</span>
            </div>
            <MarkdownPreview
              ref={previewRef}
              html={renderedHtml}
              variant="split"
              truncated={previewTruncated}
              renderedLines={previewRenderedLines}
              totalLines={previewTotalLines}
              onShowMore={showMorePreview}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

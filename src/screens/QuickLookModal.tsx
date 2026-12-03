import { useEffect, useState } from "react";
import rmdMarkUrl from "../assets/rmd-mark.svg";
import {
  closeQuickLookWindow,
  getCurrentWindowLabel,
  promoteQuickLookToEditor,
  readMarkdownFile,
  renderMarkdown,
} from "../lib/bridge";
import { useAppState } from "../state/appStore";
import { MarkdownPreview } from "../components/MarkdownPreview";

interface QuickLookModalProps {
  standalone?: boolean;
  initialPath?: string | null;
}

export function QuickLookModal({ standalone = false, initialPath = null }: QuickLookModalProps) {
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
  const [standaloneFile, setStandaloneFile] = useState<{
    id: string;
    name: string;
    path: string;
    displayPath: string;
    content: string;
    updatedAgo: string;
  } | null>(null);

  const activeFile = standalone ? standaloneFile : quickLookFile;

  useEffect(() => {
    if (!standalone || !initialPath) return;
    let cancelled = false;
    void readMarkdownFile(initialPath).then((opened) => {
      if (cancelled) return;
      setStandaloneFile({
        id: opened.path,
        name: opened.name,
        path: opened.path,
        displayPath: opened.path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || opened.path,
        content: opened.content,
        updatedAgo: "just now",
      });
    });
    return () => {
      cancelled = true;
    };
  }, [standalone, initialPath]);

  useEffect(() => {
    if (!activeFile) return;
    let cancelled = false;
    renderMarkdown(activeFile.content, activeFile.path).then((res) => {
      if (!cancelled) setHtml(res.html);
    });
    return () => {
      cancelled = true;
    };
  }, [activeFile]);

  const handleClose = () => {
    if (standalone) {
      void closeQuickLookWindow();
      return;
    }
    closeQuickLook();
  };

  const handleOpenInEditor = () => {
    if (!activeFile) return;
    if (standalone) {
      void promoteQuickLookToEditor(activeFile.path);
      return;
    }
    openWorkspaceFile({
      id: activeFile.id,
      name: activeFile.name,
      path: activeFile.path,
      displayPath: activeFile.displayPath,
      content: activeFile.content,
      updatedAgo: activeFile.updatedAgo,
    });
    setEditorMode("split");
    setScreen("editor");
    closeQuickLook();
  };

  useEffect(() => {
    if (!activeFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleClose();
      } else if (e.key === "Enter") {
        e.preventDefault();
        handleOpenInEditor();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeFile, standalone]);

  // Keep standalone path in sync when a second --quick-look targets this window.
  useEffect(() => {
    if (!standalone) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void import("../lib/bridge").then(({ listenForQuickLookOpen }) => {
      void listenForQuickLookOpen((path) => {
        if (disposed) return;
        void readMarkdownFile(path).then((opened) => {
          setStandaloneFile({
            id: opened.path,
            name: opened.name,
            path: opened.path,
            displayPath: opened.path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || opened.path,
            content: opened.content,
            updatedAgo: "just now",
          });
        });
      }).then((stop) => {
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
      });
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [standalone]);

  if (!activeFile) {
    if (standalone) {
      return <div className="quicklook-modal quicklook-modal--standalone" aria-busy="true" />;
    }
    return null;
  }

  const lineCount = activeFile.content.split(/\r?\n/).length;
  const kbSize = (new Blob([activeFile.content]).size / 1024).toFixed(1);
  const displayFullPath = `${activeFile.displayPath}\\${activeFile.name}`.replace(/\//g, "\\");

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(displayFullPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const surface = (
    <div className={`quicklook-modal ${standalone ? "quicklook-modal--standalone" : ""}`} onClick={(e) => e.stopPropagation()}>
      <header className="quicklook-header" data-tauri-drag-region>
        <div className="quicklook-title-group">
          <img src={rmdMarkUrl} alt="RMD" className="quicklook-mark" />
          <div>
            <div className="quicklook-filename">{activeFile.name}</div>
            <div className="quicklook-filepath">{displayFullPath}</div>
          </div>
        </div>

        <div className="quicklook-actions">
          <button type="button" className="quicklook-open-btn" onClick={handleOpenInEditor}>
            Open in Editor
          </button>
          <button type="button" className="quicklook-copy-btn" onClick={handleCopyPath}>
            {copied ? "Copied" : "Copy path"}
          </button>
          <button
            type="button"
            className="quicklook-close-btn"
            onClick={handleClose}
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
          <pre className="quicklook-code-view">{activeFile.content}</pre>
        )}
      </div>

      <footer className="quicklook-footer">
        <span className="quicklook-stats">
          {lineCount} lines · {kbSize} KB · Modified {activeFile.updatedAgo}
        </span>

        <div className="quicklook-toggle" role="group" aria-label="Quick Look view mode">
          <button
            type="button"
            className={`quicklook-toggle-btn ${viewMode === "read" ? "quicklook-toggle-btn--active" : ""}`}
            onClick={() => setViewMode("read")}
          >
            Read
          </button>
          <button
            type="button"
            className={`quicklook-toggle-btn ${viewMode === "code" ? "quicklook-toggle-btn--active" : ""}`}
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
  );

  if (standalone) {
    return <div className="quicklook-standalone-shell">{surface}</div>;
  }

  return (
    <div
      className="quicklook-backdrop"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Quick Look: ${activeFile.name}`}
    >
      {surface}
    </div>
  );
}

export function useQuickLookWindowMode(): { ready: boolean; standalone: boolean; path: string | null } {
  const [ready, setReady] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [path, setPath] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const label = await getCurrentWindowLabel();
      const params = new URLSearchParams(window.location.search);
      const screen = params.get("screen");
      const pathParam = params.get("path");
      if (!cancelled) {
        setStandalone(label === "quicklook" || screen === "quicklook");
        setPath(pathParam);
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return { ready, standalone, path };
}

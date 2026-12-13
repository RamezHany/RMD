import { useEffect, useState } from "react";
import rmdMarkUrl from "../assets/rmd-mark.svg";
import {
  closeQuickLookWindow,
  getCurrentWindowLabel,
  getQuickLookDocument,
  listenForQuickLookError,
  listenForQuickLookOpen,
  promoteQuickLookToEditor,
  QuickLookDocument,
  readMarkdownFile,
  renderMarkdown,
} from "../lib/bridge";
import { useAppState } from "../state/appStore";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { MarkdownPreview } from "../components/MarkdownPreview";

interface QuickLookModalProps {
  standalone?: boolean;
  initialPath?: string | null;
}

interface StandaloneFile {
  id: string;
  name: string;
  path: string;
  displayPath: string;
  content: string;
  updatedAgo: string;
}

function toStandaloneFile(document: QuickLookDocument): StandaloneFile {
  return {
    id: document.path,
    name: document.name,
    path: document.path,
    displayPath: document.path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || document.path,
    content: document.content,
    updatedAgo: "just now",
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function QuickLookModal({ standalone = false, initialPath = null }: QuickLookModalProps) {
  const {
    quickLookFile,
    closeQuickLook,
    openWorkspaceFile,
    setScreen,
    setEditorMode,
    settings,
  } = useAppState();

  const [viewMode, setViewMode] = useState<"read" | "code">("read");
  const [html, setHtml] = useState("");
  const [htmlLoading, setHtmlLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [standaloneFile, setStandaloneFile] = useState<StandaloneFile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const activeFile = standalone ? standaloneFile : quickLookFile;

  // The document is kept in Rust state so a freshly opened window gets its content even when
  // the ready event fires before this webview has registered a listener.
  useEffect(() => {
    if (!standalone) return;
    let cancelled = false;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let unlistenError: (() => void) | undefined;

    const apply = (document: QuickLookDocument) => {
      if (cancelled) return;
      setLoadError(null);
      setStandaloneFile(toStandaloneFile(document));
    };

    void getQuickLookDocument()
      .then((document) => {
        if (document) apply(document);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(errorMessage(error));
      });

    void listenForQuickLookOpen(apply)
      .then((stop) => {
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
      })
      .catch((error) => {
        if (!cancelled) setLoadError(errorMessage(error));
      });

    void listenForQuickLookError((detail) => {
      if (!cancelled) setLoadError(detail);
    })
      .then((stop) => {
        if (disposed) {
          stop();
          return;
        }
        unlistenError = stop;
      })
      .catch((error) => {
        if (!cancelled) setLoadError(errorMessage(error));
      });

    if (initialPath) {
      void readMarkdownFile(initialPath)
        .then((opened) => {
          apply({ path: opened.path, name: opened.name, content: opened.content });
        })
        .catch((error) => {
          if (!cancelled) setLoadError(errorMessage(error));
        });
    }

    return () => {
      cancelled = true;
      disposed = true;
      unlisten?.();
      unlistenError?.();
    };
  }, [standalone, initialPath]);

  useEffect(() => {
    if (!activeFile) return;
    let cancelled = false;
    setHtmlLoading(true);
    setHtml("");
    renderMarkdown(activeFile.content, activeFile.path)
      .then((res) => {
        if (!cancelled) setHtml(res.html);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setHtmlLoading(false);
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
      void promoteQuickLookToEditor(activeFile.path).catch((error) => {
        setLoadError(errorMessage(error));
      });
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

  // Keep dismissal available while the document is still loading or failed to load.
  useEffect(() => {
    if (!standalone && !quickLookFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleClose();
      } else if (e.key === "Enter" && activeFile) {
        e.preventDefault();
        handleOpenInEditor();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeFile, standalone, quickLookFile]);

  if (!activeFile) {
    if (!standalone) return null;
    return (
      <div className="quicklook-standalone-shell">
        <div className="quicklook-modal quicklook-modal--standalone">
          <header className="quicklook-header" data-tauri-drag-region>
            <div className="quicklook-title-group">
              <img src={rmdMarkUrl} alt="RMD" className="quicklook-mark" />
              <div>
                <div className="quicklook-filename">Quick Look</div>
                <div className="quicklook-filepath">
                  {loadError ?? "Loading preview…"}
                </div>
              </div>
            </div>
            <div className="quicklook-actions">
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
            {loadError ? (
              <p className="app-loader__label">{loadError}</p>
            ) : (
              <LoadingIndicator label="Loading document…" fill />
            )}
          </div>
        </div>
      </div>
    );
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
    <div
      className={`quicklook-modal ${standalone ? "quicklook-modal--standalone" : ""}`}
      onClick={(e) => e.stopPropagation()}
    >
      <header className="quicklook-header" data-tauri-drag-region>
        <div className="quicklook-title-group">
          <img src={rmdMarkUrl} alt="RMD" className="quicklook-mark" />
          <div>
            <div className="quicklook-filename">
              <span dir="auto" className="bidi-isolate">
                {activeFile.name}
              </span>
            </div>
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
          <MarkdownPreview html={html} variant="quicklook" loading={htmlLoading} />
        ) : (
          <pre className="quicklook-code-view">
            {activeFile.content.split("\n").map((line, index) => (
              <span key={index} dir="auto">
                {index > 0 ? "\n" : ""}
                {line}
              </span>
            ))}
          </pre>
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
          <span>{settings.shortcuts.quickLook} — Quick Look</span>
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

import { useEffect, useRef, useState } from "react";
import rmdMarkUrl from "../assets/rmd-mark.svg";
import {
  closeQuickLookWindow,
  getCurrentWindowLabel,
  getQuickLookDocument,
  listenForQuickLookError,
  listenForQuickLookOpen,
  PREVIEW_CHUNK_LINES,
  promoteQuickLookToEditor,
  QuickLookDocument,
  readMarkdownFile,
  RenderedMarkdown,
  renderMarkdown,
} from "../lib/bridge";
import { useAppState } from "../state/appStore";
import {
  capQuickLookContent,
  formatQuickLookDisplayPath,
  isInteractiveControl,
  trappedTabTarget,
} from "../lib/quicklook";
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
  truncated: boolean;
  updatedAgo: string;
}

function toStandaloneFile(document: QuickLookDocument): StandaloneFile {
  return {
    id: document.path,
    name: document.name,
    path: document.path,
    // Keep native separators: the path is shown verbatim and copied verbatim.
    displayPath: formatQuickLookDisplayPath(document.path),
    content: document.content,
    truncated: document.truncated,
    updatedAgo: "just now",
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function QuickLookModal({ standalone = false, initialPath = null }: QuickLookModalProps) {
  const {
    quickLookFile,
    quickLookError,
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
  const [preview, setPreview] = useState<RenderedMarkdown | null>(null);

  const activeFile = standalone ? standaloneFile : quickLookFile;

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const activeFileRef = useRef(activeFile);
  const closeRef = useRef<() => void>(() => undefined);
  const openInEditorRef = useRef<() => void>(() => undefined);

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
          // This path bypasses the Rust Quick Look cap, so bound it here too.
          const capped = capQuickLookContent(opened.content);
          apply({
            path: opened.path,
            name: opened.name,
            content: capped.content,
            truncated: capped.truncated,
          });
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
    setPreview(null);
    renderMarkdown(activeFile.content, activeFile.path, PREVIEW_CHUNK_LINES)
      .then((res) => {
        if (!cancelled) {
          setHtml(res.html);
          setPreview(res);
        }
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

  activeFileRef.current = activeFile;
  closeRef.current = handleClose;
  openInEditorRef.current = handleOpenInEditor;

  // Remember what was focused before Quick Look opened and give it back on close.
  useEffect(() => {
    if (!standalone && !quickLookFile) return;
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const previous = restoreFocusRef.current;
      if (previous?.isConnected) previous.focus();
    };
  }, [standalone, quickLookFile]);

  // Move focus into the dialog as soon as it appears (including while loading).
  useEffect(() => {
    dialogRef.current?.focus();
  }, [activeFile, standalone]);

  // Escape/Enter close or promote the file. Controls inside the dialog keep
  // their own keyboard behaviour, and Tab stays within the dialog.
  useEffect(() => {
    if (!standalone && !quickLookFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const focusables = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []
      );
      if (e.key === "Tab" && focusables.length > 0) {
        const next = trappedTabTarget(
          focusables,
          document.activeElement as HTMLElement | null,
          e.shiftKey
        );
        if (next) {
          e.preventDefault();
          next.focus();
        }
        return;
      }
      if (isInteractiveControl(e.target)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === "Enter" && activeFileRef.current) {
        e.preventDefault();
        openInEditorRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [standalone, quickLookFile]);

  if (!activeFile) {
    if (!standalone) return null;
    return (
      <div ref={dialogRef} tabIndex={-1} className="quicklook-standalone-shell">
        <div className="quicklook-modal quicklook-modal--standalone">
          <header className="quicklook-header" data-tauri-drag-region>
            <div className="quicklook-title-group">
              <img src={rmdMarkUrl} alt="RMD" className="quicklook-mark" />
              <div>
                <div className="quicklook-filename">Quick Look</div>
                <div className="quicklook-filepath">
                  {loadError ?? quickLookError ?? "Loading preview…"}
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
            {loadError ?? quickLookError ? (
              <p className="app-loader__label">{loadError ?? quickLookError}</p>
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
  // Use the path exactly as the OS gave it: no separator rewriting for display or clipboard.
  const displayFullPath = activeFile.path;
  const fileTruncated = "truncated" in activeFile ? activeFile.truncated : false;
  const previewTruncated = fileTruncated || Boolean(preview?.truncated);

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

      {quickLookError && !standalone && (
        <div className="quicklook-error" role="alert">
          {quickLookError}
        </div>
      )}

      {previewTruncated && (
        <div className="quicklook-truncated-notice" role="status">
          Preview shows only the beginning of this file
          {preview?.truncated
            ? ` (${preview.rendered_lines.toLocaleString()} of ${preview.total_lines.toLocaleString()} lines)`
            : ""}
          . Open in Editor for the full document.
        </div>
      )}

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
    return (
      <div ref={dialogRef} tabIndex={-1} className="quicklook-standalone-shell">
        {surface}
      </div>
    );
  }

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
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

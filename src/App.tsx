import { message } from "@tauri-apps/plugin-dialog";
import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { AppStateProvider, useAppState } from "./state/appStore";
import { UpdateCheckProvider } from "./state/updateCheck";
import { TitleBar } from "./components/TitleBar";
import { StatusBar } from "./components/StatusBar";
import { EditorWorkspace } from "./screens/EditorWorkspace";
import { QuickLookModal, useQuickLookWindowMode } from "./screens/QuickLookModal";
import { SetupScreen } from "./screens/SetupScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { AboutScreen } from "./screens/AboutScreen";
import { WelcomeScreen } from "./screens/WelcomeScreen";
import {
  askSaveBeforeClose,
  finishWindowClose,
  listenForNativeFileDrops,
  listenForQuickLookError,
  listenForWindowCloseRequest,
  logWebviewError,
  effectivePreviewTheme,
  printDocument,
} from "./lib/bridge";
import { ErrorScreen } from "./screens/ErrorScreen";
import { LoadingIndicator } from "./components/LoadingIndicator";
import {
  ShortcutAction,
  eventMatchesShortcut,
  isRecordingShortcut,
} from "./lib/shortcuts";
import { isInteractiveControl } from "./lib/quicklook";
import { NON_MARKDOWN_DROP_MESSAGE, isMarkdownFileName } from "./lib/files";

class RmdErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void logWebviewError(error.message, info.componentStack ?? undefined);
  }

  render() {
    if (this.state.error) return <ErrorScreen error={this.state.error} />;
    return this.props.children;
  }
}

function RmdShell() {
  const quickLookWindow = useQuickLookWindowMode();
  const closingRef = useRef(false);
  const [dropError, setDropError] = useState<string | null>(null);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const source = event.filename
        ? `${event.filename}:${event.lineno}:${event.colno}`
        : undefined;
      void logWebviewError(event.message, source);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      void logWebviewError(`Unhandled promise rejection: ${String(event.reason)}`);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForQuickLookError((detail) => {
      void message(`Quick Look could not be opened.\n${detail}`, {
        title: "Quick Look failed",
        kind: "error",
      }).catch(() => undefined);
    }).then((stop) => {
      if (disposed) {
        stop();
        return;
      }
      unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const {
    screen,
    setEditorMode,
    openLocalFilePicker,
    openFolderPicker,
    saveActiveFile,
    saveActiveFileAs,
    saveAllDirtyTabs,
    createUntitledFile,
    openSettingsAt,
    openDroppedFile,
    openPathFromDisk,
    closeTab,
    activeTab,
    activeTabId,
    renderedHtml,
    tabs,
    selectTab,
    settingsReady,
    settings,
    toggleSidebar,
    openQuickLook,
    closeQuickLook,
    quickLookFile,
    saveError,
    dismissSaveError,
    saveTabAs,
  } = useAppState();

  useEffect(() => {
    const runAction = (action: ShortcutAction) => {
      switch (action) {
        case "openFile":
          void openLocalFilePicker();
          break;
        case "openFolder":
          void openFolderPicker();
          break;
        case "save":
          void saveActiveFile();
          break;
        case "saveAs":
          void saveActiveFileAs();
          break;
        case "newFile":
          createUntitledFile();
          break;
        case "closeTab":
          if (activeTab) void closeTab(activeTab.id);
          break;
        case "nextTab": {
          if (tabs.length === 0) return;
          const idx = Math.max(
            0,
            tabs.findIndex((tab) => tab.id === activeTabId)
          );
          const next = tabs[(idx + 1) % tabs.length];
          selectTab(next.id);
          break;
        }
        case "prevTab": {
          if (tabs.length === 0) return;
          const idx = Math.max(
            0,
            tabs.findIndex((tab) => tab.id === activeTabId)
          );
          const prev = tabs[(idx - 1 + tabs.length) % tabs.length];
          selectTab(prev.id);
          break;
        }
        case "modeCode":
          setEditorMode("code");
          break;
        case "modeWrite":
          setEditorMode("write");
          break;
        case "modeSplit":
          setEditorMode("split");
          break;
        case "modeRead":
          setEditorMode("read");
          break;
        case "quickLook":
          openQuickLook();
          break;
        case "toggleSidebar":
          toggleSidebar();
          break;
        case "settings":
          openSettingsAt("general");
          break;
        case "find":
          // CodeMirror owns Ctrl+F when the editor is focused; still allow a global fallback event.
          window.dispatchEvent(new CustomEvent("rmd://find-in-file"));
          break;
        default:
          break;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // #187: a recorder owns the keyboard while capturing; never run an app action.
      if (isRecordingShortcut()) return;

      // Editors and the webview may mark chords as handled in the bubble phase;
      // capture them first so app shortcuts such as Ctrl+S still run.
      if (e.key === "Escape" && quickLookFile && !isInteractiveControl(e.target)) {
        e.preventDefault();
        closeQuickLook();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        void printDocument(renderedHtml, effectivePreviewTheme());
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const typingInField =
        tag === "input" ||
        tag === "textarea" ||
        target?.isContentEditable ||
        target?.closest?.(".ProseMirror, .cm-content, .codemirror-host");

      for (const [action, chord] of Object.entries(settings.shortcuts) as Array<
        [ShortcutAction, string]
      >) {
        if (!eventMatchesShortcut(e, chord)) continue;

        // Let CodeMirror handle find when focused inside the editor host.
        if (action === "find" && target?.closest?.(".codemirror-host")) {
          return;
        }

        // Don't steal printable chords while typing in fields or the editor.
        // Only chorded shortcuts (Ctrl/Meta/Alt) may fire there.
        const chorded = /ctrl|meta|cmd|win|alt/i.test(chord);
        if (!chorded && typingInField) {
          continue;
        }
        // Sidebar file rows handle Quick Look themselves.
        if (action === "quickLook" && target?.closest?.(".file-row")) {
          continue;
        }

        e.preventDefault();
        runAction(action);
        return;
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    openLocalFilePicker,
    openFolderPicker,
    saveActiveFile,
    saveActiveFileAs,
    saveAllDirtyTabs,
    createUntitledFile,
    openSettingsAt,
    setEditorMode,
    closeTab,
    activeTab,
    activeTabId,
    renderedHtml,
    tabs,
    selectTab,
    settings.shortcuts,
    settings.runInBackground,
    toggleSidebar,
    openQuickLook,
    closeQuickLook,
    quickLookFile,
  ]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForNativeFileDrops((paths) => {
      void openPathFromDisk(paths[0]);
    }).then((stop) => {
      if (disposed) {
        stop();
        return;
      }
      unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [openPathFromDisk]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForWindowCloseRequest(async (event) => {
      event.preventDefault();
      if (closingRef.current) return;
      const dirty = tabs.filter((tab) => tab.content !== tab.savedContent);
      if (dirty.length > 0) {
        const choice = await askSaveBeforeClose(dirty.map((tab) => tab.name));
        if (disposed) return;
        if (choice === "Cancel") return;
        if (choice === "Save" && !(await saveAllDirtyTabs())) return;
      }
      closingRef.current = true;
      try {
        // With "Run in background" on this hides the window; the tray keeps the app alive.
        await finishWindowClose(settings.runInBackground);
      } finally {
        // Reset so a later close after restoring from the tray is still handled.
        closingRef.current = false;
      }
    }).then((stop) => {
      if (disposed) {
        stop();
        return;
      }
      unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [tabs, saveAllDirtyTabs, settings.runInBackground]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (tabs.some((tab) => tab.content !== tab.savedContent)) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [tabs]);

  const handleWindowDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    if (screen === "welcome") return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    e.preventDefault();
    // #244: match the native drop filter in every runtime.
    if (!isMarkdownFileName(file.name)) {
      setDropError(NON_MARKDOWN_DROP_MESSAGE);
      window.setTimeout(() => setDropError(null), 4000);
      return;
    }
    setDropError(null);
    const content = await file.text();
    openDroppedFile(file.name, content);
  };

  if (!quickLookWindow.ready || !settingsReady) {
    return (
      <div className="app-shell app-shell--loading" aria-busy="true">
        <LoadingIndicator label="Starting RMD…" fill />
      </div>
    );
  }

  if (quickLookWindow.standalone) {
    return (
      <QuickLookModal standalone initialPath={quickLookWindow.path} />
    );
  }

  return (
    <div
      className="app-shell"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleWindowDrop}
    >
      <TitleBar />
      {dropError && (
        <div className="file-conflict-banner" role="alert">
          <div className="file-conflict-banner__copy">
            <strong>File not opened</strong>
            <span>{dropError}</span>
          </div>
          <div className="file-conflict-banner__actions">
            <button type="button" className="rh-btn rh-btn--ghost" onClick={() => setDropError(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      {saveError && (
        <div className="file-conflict-banner" role="alert">
          <div className="file-conflict-banner__copy">
            <strong>Save failed</strong>
            <span>{saveError.message}</span>
          </div>
          <div className="file-conflict-banner__actions">
            <button
              type="button"
              className="rh-btn rh-btn--primary"
              onClick={() => void saveTabAs(saveError.tabId)}
            >
              Save As…
            </button>
            <button type="button" className="rh-btn rh-btn--ghost" onClick={dismissSaveError}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      <main className="app-body">
        {screen === "setup" && <SetupScreen />}
        {screen === "welcome" && <WelcomeScreen />}
        {screen === "settings" && <SettingsScreen />}
        {screen === "about" && <AboutScreen />}
        {screen === "editor" && <EditorWorkspace />}
      </main>
      <StatusBar />
      <QuickLookModal />
    </div>
  );
}

export default function App() {
  return (
    <RmdErrorBoundary>
      <AppStateProvider>
        <UpdateCheckProvider>
          <RmdShell />
        </UpdateCheckProvider>
      </AppStateProvider>
    </RmdErrorBoundary>
  );
}

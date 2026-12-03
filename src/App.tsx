import { useEffect } from "react";
import { AppStateProvider, useAppState } from "./state/appStore";
import { TitleBar } from "./components/TitleBar";
import { StatusBar } from "./components/StatusBar";
import { EditorWorkspace } from "./screens/EditorWorkspace";
import { QuickLookModal } from "./screens/QuickLookModal";
import { SetupScreen } from "./screens/SetupScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { AboutScreen } from "./screens/AboutScreen";
import { WelcomeScreen } from "./screens/WelcomeScreen";
import { listenForNativeFileDrops } from "./lib/bridge";

function RmdShell() {
  const {
    screen,
    setEditorMode,
    openLocalFilePicker,
    openFolderPicker,
    saveActiveFile,
    saveActiveFileAs,
    createUntitledFile,
    openSettingsAt,
    openDroppedFile,
    openPathFromDisk,
    closeTab,
    activeTab,
    tabs,
    settingsReady,
  } = useAppState();

  useEffect(() => {
    // TODO(issue): Expand global shortcut manager with customizable bindings from Settings
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      if (e.key.toLowerCase() === "o" && e.shiftKey) {
        e.preventDefault();
        void openFolderPicker();
      } else if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        void openLocalFilePicker();
      } else if (e.key.toLowerCase() === "s" && e.shiftKey) {
        e.preventDefault();
        void saveActiveFileAs();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveActiveFile();
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        createUntitledFile();
      } else if (e.key === ",") {
        e.preventDefault();
        openSettingsAt("general");
      } else if (e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        setEditorMode("split");
      } else if (e.key.toLowerCase() === "w" && activeTab) {
        e.preventDefault();
        void closeTab(activeTab.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    openLocalFilePicker,
    openFolderPicker,
    saveActiveFile,
    saveActiveFileAs,
    createUntitledFile,
    openSettingsAt,
    setEditorMode,
    closeTab,
    activeTab,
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
    const content = await file.text();
    openDroppedFile(file.name, content);
  };

  if (!settingsReady) {
    return <div className="app-shell" aria-busy="true" />;
  }

  return (
    <div
      className="app-shell"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleWindowDrop}
    >
      <TitleBar />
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
    <AppStateProvider>
      <RmdShell />
    </AppStateProvider>
  );
}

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

function RmdShell() {
  const {
    screen,
    setEditorMode,
    openLocalFilePicker,
    saveActiveFile,
    openSettingsAt,
    openDroppedFile,
  } = useAppState();

  useEffect(() => {
    // TODO(issue): Expand global shortcut manager with customizable bindings from Settings
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        openLocalFilePicker();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveActiveFile();
      } else if (e.key === ",") {
        e.preventDefault();
        openSettingsAt("general");
      } else if (e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        setEditorMode("split");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openLocalFilePicker, saveActiveFile, openSettingsAt, setEditorMode]);

  const handleWindowDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    if (screen === "welcome") return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    e.preventDefault();
    const content = await file.text();
    openDroppedFile(file.name, content);
  };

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

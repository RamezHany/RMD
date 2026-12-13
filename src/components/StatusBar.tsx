import { useAppState } from "../state/appStore";

export function StatusBar() {
  const { screen, editorMode, cursor, activeTab, settings } = useAppState();
  const readOnlyTag = activeTab?.readOnly ? "Read-only · " : "";

  if (screen === "about") {
    return (
      <footer className="statusbar">
        <span>About · RMD v{__RMD_VERSION__}</span>
        <span>
          {settings.checkForUpdates ? "Update checks on · only network call" : "Zero network calls"} ·
          ~10 MB
        </span>
      </footer>
    );
  }

  if (screen === "settings") {
    return (
      <footer className="statusbar">
        <span>Settings · RMD v{__RMD_VERSION__}</span>
        <span>{settings.checkForUpdates ? "Update checks on · no AI" : "Offline · no AI"}</span>
      </footer>
    );
  }

  if (screen !== "editor" || editorMode === "read") {
    return null;
  }

  if (editorMode === "write") {
    return (
      <footer className="statusbar statusbar--muted">
        <span>{readOnlyTag}Write mode · edits save as Markdown · No AI build</span>
        <span style={{ color: "var(--text-faint)" }}>
          Ln {cursor.line}, Col {cursor.col} · UTF-8
        </span>
      </footer>
    );
  }

  if (editorMode === "code") {
    return (
      <footer className="statusbar">
        <span>
          Ln {cursor.line}, Col {cursor.col} · UTF-8 · Markdown · {cursor.lineCount} lines
        </span>
        <span>
          {readOnlyTag}Code mode — {settings.shortcuts.modeSplit} switches to Split (live preview)
        </span>
      </footer>
    );
  }

  return (
    <footer className="statusbar statusbar--muted">
      <span>
        Ln {cursor.line}, Col {cursor.col} · UTF-8 · Markdown · {cursor.lineCount} lines
      </span>
      <span style={{ color: "var(--text-faint)" }}>{readOnlyTag}Split mode · Live preview</span>
    </footer>
  );
}

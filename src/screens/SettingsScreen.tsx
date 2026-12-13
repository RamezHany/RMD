import { EditorMode, SettingsSection, useAppState } from "../state/appStore";
import {
  useUpdateCheck,
  type AvailableUpdate,
  type UpdateCheckStatus,
} from "../state/updateCheck";
import { confirmAndOpenExternalUrl, detectDesktopPlatform } from "../lib/bridge";
import { quickLookEntryHint } from "../lib/quicklook";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  SHORTCUT_LABELS,
  ShortcutAction,
  findShortcutConflicts,
  formatShortcutEvent,
  startShortcutRecording,
} from "../lib/shortcuts";
import { useEffect, useState } from "react";

const NAV_ITEMS: { id: SettingsSection; label: string }[] = [
  { id: "general", label: "General" },
  { id: "editor", label: "Editor" },
  { id: "quicklook", label: "Quick Look" },
  { id: "appearance", label: "Appearance" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "about", label: "About" },
];

const VIEW_MODES: { id: EditorMode; label: string }[] = [
  { id: "read", label: "Read" },
  { id: "write", label: "Write" },
  { id: "split", label: "Split" },
  { id: "code", label: "Code" },
];

function updateStatusLine(
  enabled: boolean,
  status: UpdateCheckStatus,
  available: AvailableUpdate | null
): string {
  if (!enabled) return "Off — RMD makes no network requests.";
  switch (status) {
    case "checking":
      return "Checking for updates…";
    case "available":
      return `v${available?.version ?? ""} is available.`;
    case "current":
      return "You're up to date.";
    case "error":
      return "Last check failed — RMD will retry later.";
    default:
      return "Checks run at launch and every 6 hours.";
  }
}

export function SettingsScreen() {
  const {
    settingsSection,
    openSettingsAt,
    settings,
    updateSettings,
    setScreen,
  } = useAppState();
  const { status, available, checkNow } = useUpdateCheck();
  const [capturingAction, setCapturingAction] = useState<ShortcutAction | null>(null);
  const [shortcutConflict, setShortcutConflict] = useState<string | null>(null);

  useEffect(() => {
    if (!capturingAction) return;
    // #187: block the global capture-phase handler and other window listeners.
    const stopRecording = startShortcutRecording();
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
      const chord = formatShortcutEvent(e);
      const conflicts = findShortcutConflicts(settings.shortcuts, capturingAction, chord);
      if (conflicts.length > 0) {
        setShortcutConflict(
          `"${chord}" is already used by ${SHORTCUT_LABELS[conflicts[0]]}. Choose another key.`
        );
        return;
      }
      setShortcutConflict(null);
      updateSettings({
        shortcuts: {
          ...settings.shortcuts,
          [capturingAction]: chord,
        },
      });
      setCapturingAction(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      stopRecording();
    };
  }, [capturingAction, settings.shortcuts, updateSettings]);

  return (
    <div className="editor-main">
      <aside className="settings-sidebar">
        <div className="sidebar-section-label">SETTINGS</div>
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`settings-nav-item ${
              settingsSection === item.id ? "settings-nav-item--active" : ""
            }`}
            onClick={() => openSettingsAt(item.id)}
          >
            {item.label}
          </button>
        ))}

        <div className="sidebar-spacer" />
        <button
          type="button"
          className="rh-btn rh-btn--ghost"
          style={{ margin: "0 8px" }}
          onClick={() => setScreen("editor")}
        >
          Back to Editor
        </button>
      </aside>

      <section className="settings-content">
        {settingsSection === "general" && (
          <div>
            <h1 className="settings-heading">General</h1>
            <p className="settings-subheading">
              How RMD opens, previews, and stays out of your way.
            </p>

            <div className="settings-group-label">DEFAULT VIEW</div>
            <div className="rh-segment" role="group" aria-label="Default view">
              {VIEW_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`rh-segment-btn ${
                    settings.defaultView === m.id ? "rh-segment-btn--active" : ""
                  }`}
                  onClick={() => updateSettings({ defaultView: m.id })}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="settings-group-label">WORKSPACE FOLDER</div>
            <div style={{ maxWidth: 420 }}>
              <input
                className="rh-input rh-input--mono"
                value={settings.workspaceFolder}
                onChange={(e) => updateSettings({ workspaceFolder: e.target.value })}
              />
            </div>

            <div className="settings-group-label">QUICK LOOK SHORTCUT</div>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <span className="rh-keycap">{settings.quickLookShortcut}</span>
              <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                {quickLookEntryHint(detectDesktopPlatform()).replace(/`/g, "")}
              </span>
            </div>

            <div className="settings-group-label">BEHAVIOUR</div>
            <div className="settings-toggle-stack">
              <div className="settings-toggle-row">
                <span>Set RMD as the default app for .md files</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Set RMD as the default app for .md files"
                  aria-checked={settings.setDefaultAppForMd}
                  className={`rh-switch ${settings.setDefaultAppForMd ? "rh-switch--on" : ""}`}
                  onClick={() =>
                    updateSettings({ setDefaultAppForMd: !settings.setDefaultAppForMd })
                  }
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>

              <div className="settings-toggle-row">
                <span>Run in the background — Quick Look stays instant</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Run in the background"
                  aria-checked={settings.runInBackground}
                  className={`rh-switch ${settings.runInBackground ? "rh-switch--on" : ""}`}
                  onClick={() =>
                    updateSettings({ runInBackground: !settings.runInBackground })
                  }
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>

              <div className="settings-toggle-row">
                <span>Launch RMD at login</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Launch RMD at login"
                  aria-checked={settings.launchAtLogin}
                  className={`rh-switch ${settings.launchAtLogin ? "rh-switch--on" : ""}`}
                  onClick={() => updateSettings({ launchAtLogin: !settings.launchAtLogin })}
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>
            </div>

            <div className="settings-group-label">UPDATES</div>
            <div className="settings-toggle-stack">
              <div className="settings-toggle-row">
                <span>Check for updates automatically</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Check for updates automatically"
                  aria-checked={settings.checkForUpdates}
                  className={`rh-switch ${settings.checkForUpdates ? "rh-switch--on" : ""}`}
                  onClick={() =>
                    updateSettings({ checkForUpdates: !settings.checkForUpdates })
                  }
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>
            </div>
            <p className="settings-footnote" style={{ marginTop: 8 }}>
              Off by default. When on, RMD checks GitHub once at launch and every 6 hours — this is
              the only network request RMD ever makes. When off, RMD is fully offline.
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12 }}>
              <button
                type="button"
                className="rh-btn rh-btn--ghost"
                disabled={!settings.checkForUpdates || status === "checking"}
                onClick={() => void checkNow()}
              >
                {status === "checking" ? "Checking…" : "Check now"}
              </button>
              <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                {updateStatusLine(settings.checkForUpdates, status, available)}
              </span>
              {settings.checkForUpdates && status === "available" && available && (
                <button
                  type="button"
                  className="rh-btn rh-btn--ghost"
                  onClick={() => void confirmAndOpenExternalUrl(available.releaseUrl)}
                >
                  View release ↗
                </button>
              )}
            </div>

            <div className="settings-divider" />
            <p className="settings-footnote">
              RMD v{__RMD_VERSION__} — editor &amp; viewer. The offline assistant arrives in a later release.
            </p>
          </div>
        )}

        {settingsSection === "editor" && (
          <div>
            <h1 className="settings-heading">Editor</h1>
            <p className="settings-subheading">
              CodeMirror 6 typography, wrapping, and autosave behaviour.
            </p>
            <div className="settings-group-label">FONT SIZE</div>
            <div className="rh-segment" style={{ width: 240 }}>
              {[12, 13, 14, 15].map((size) => (
                <button
                  key={size}
                  type="button"
                  className={`rh-segment-btn ${
                    settings.editorFontSize === size ? "rh-segment-btn--active" : ""
                  }`}
                  onClick={() => updateSettings({ editorFontSize: size })}
                >
                  {size}px
                </button>
              ))}
            </div>

            <div className="settings-group-label">TAB SIZE</div>
            <div className="rh-segment" role="group" aria-label="Tab size" style={{ width: 240 }}>
              {[2, 4, 8].map((size) => (
                <button
                  key={size}
                  type="button"
                  className={`rh-segment-btn ${
                    settings.tabSize === size ? "rh-segment-btn--active" : ""
                  }`}
                  aria-pressed={settings.tabSize === size}
                  onClick={() => updateSettings({ tabSize: size })}
                >
                  {size} spaces
                </button>
              ))}
            </div>

            <div className="settings-group-label">OPTIONS</div>
            <div className="settings-toggle-stack">
              <div className="settings-toggle-row">
                <span>Wrap long lines in Code and Split modes</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Wrap long lines in Code and Split modes"
                  aria-checked={settings.wordWrap}
                  className={`rh-switch ${settings.wordWrap ? "rh-switch--on" : ""}`}
                  onClick={() => updateSettings({ wordWrap: !settings.wordWrap })}
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>
              <div className="settings-toggle-row">
                <span>Show line numbers in gutter</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Show line numbers in gutter"
                  aria-checked={settings.lineNumbers}
                  className={`rh-switch ${settings.lineNumbers ? "rh-switch--on" : ""}`}
                  onClick={() => updateSettings({ lineNumbers: !settings.lineNumbers })}
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>
              <div className="settings-toggle-row">
                <span>Autosave changes while editing</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Autosave changes while editing"
                  aria-checked={settings.autosave}
                  className={`rh-switch ${settings.autosave ? "rh-switch--on" : ""}`}
                  onClick={() => updateSettings({ autosave: !settings.autosave })}
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>
            </div>
          </div>
        )}

        {settingsSection === "quicklook" && (
          <div>
            <h1 className="settings-heading">Quick Look</h1>
            <p className="settings-subheading">
              Instant floating preview for a .md file you are working with in RMD.
            </p>
            <div className="settings-group-label">ACTIVATION SHORTCUT</div>
            <span className="rh-keycap">{settings.quickLookShortcut}</span>
            <p className="settings-footnote" style={{ marginTop: 10 }}>
              {quickLookEntryHint(detectDesktopPlatform()).replace(/`/g, "")}
            </p>
            <p className="settings-footnote" style={{ marginTop: 18 }}>
              Press Esc to close Quick Look, or Enter to open the file in the editor.
            </p>
          </div>
        )}

        {settingsSection === "appearance" && (
          <div>
            <h1 className="settings-heading">Appearance</h1>
            <p className="settings-subheading">
              RH Navy workspace chrome with light, dark, or automatic GitHub preview paper.
            </p>
            <div className="settings-group-label">PREVIEW PAPER THEME</div>
            <div className="rh-segment" style={{ width: 300 }} role="group" aria-label="Preview theme">
              <button
                type="button"
                className={`rh-segment-btn ${
                  settings.previewTheme === "system" ? "rh-segment-btn--active" : ""
                }`}
                aria-pressed={settings.previewTheme === "system"}
                onClick={() => updateSettings({ previewTheme: "system" })}
              >
                System
              </button>
              <button
                type="button"
                className={`rh-segment-btn ${
                  settings.previewTheme === "light" ? "rh-segment-btn--active" : ""
                }`}
                aria-pressed={settings.previewTheme === "light"}
                onClick={() => updateSettings({ previewTheme: "light" })}
              >
                GitHub Light
              </button>
              <button
                type="button"
                className={`rh-segment-btn ${
                  settings.previewTheme === "dark" ? "rh-segment-btn--active" : ""
                }`}
                aria-pressed={settings.previewTheme === "dark"}
                onClick={() => updateSettings({ previewTheme: "dark" })}
              >
                RH Navy Dark
              </button>
            </div>
          </div>
        )}

        {settingsSection === "shortcuts" && (
          <div>
            <h1 className="settings-heading">Shortcuts</h1>
            <p className="settings-subheading">
              Click a binding to rebind it. Conflicts are blocked before they save.
            </p>
            <div className="shortcuts-table">
              {SHORTCUT_ACTIONS.map((action) => (
                <div className="shortcuts-row" key={action}>
                  <span>{SHORTCUT_LABELS[action]}</span>
                  <button
                    type="button"
                    className="rh-keycap"
                    style={{ minWidth: 130, cursor: "pointer" }}
                    onClick={() => {
                      setShortcutConflict(null);
                      setCapturingAction(action);
                    }}
                  >
                    {capturingAction === action
                      ? "Press key…"
                      : settings.shortcuts[action]}
                  </button>
                </div>
              ))}
            </div>
            {shortcutConflict && (
              <p className="settings-footnote" style={{ color: "#ffa567", marginTop: 12 }}>
                {shortcutConflict}
              </p>
            )}
            <div style={{ marginTop: 18 }}>
              <button
                type="button"
                className="rh-btn rh-btn--ghost"
                onClick={() => {
                  setShortcutConflict(null);
                  setCapturingAction(null);
                  updateSettings({
                    shortcuts: { ...DEFAULT_SHORTCUTS },
                    quickLookShortcut: DEFAULT_SHORTCUTS.quickLook,
                  });
                }}
              >
                Reset to defaults
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

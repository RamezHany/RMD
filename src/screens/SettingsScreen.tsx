import { EditorMode, SettingsSection, useAppState } from "../state/appStore";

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

export function SettingsScreen() {
  const {
    settingsSection,
    openSettingsAt,
    settings,
    updateSettings,
    setScreen,
  } = useAppState();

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
        {/* TODO(issue): Persist settings changes to platform config JSON via Rust commands */}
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
                Works in File Explorer and on the Desktop.
              </span>
            </div>

            <div className="settings-group-label">BEHAVIOUR</div>
            <div className="settings-toggle-stack">
              <div className="settings-toggle-row">
                <span>Set RMD as the default app for .md files</span>
                <button
                  type="button"
                  role="switch"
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
                  aria-checked={settings.launchAtLogin}
                  className={`rh-switch ${settings.launchAtLogin ? "rh-switch--on" : ""}`}
                  onClick={() => updateSettings({ launchAtLogin: !settings.launchAtLogin })}
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>
            </div>

            <div className="settings-divider" />
            <p className="settings-footnote">
              RMD v0.1 — editor &amp; viewer. The offline assistant arrives in a later release.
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

            <div className="settings-group-label">OPTIONS</div>
            <div className="settings-toggle-stack">
              <div className="settings-toggle-row">
                <span>Wrap long lines in Code and Split modes</span>
                <button
                  type="button"
                  role="switch"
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
                  aria-checked={settings.lineNumbers}
                  className={`rh-switch ${settings.lineNumbers ? "rh-switch--on" : ""}`}
                  onClick={() => updateSettings({ lineNumbers: !settings.lineNumbers })}
                >
                  <span className="rh-switch-knob" />
                </button>
              </div>
              <div className="settings-toggle-row">
                {/* TODO(issue): Implement debounced disk autosave and conflict checks */}
                <span>Autosave changes while editing</span>
                <button
                  type="button"
                  role="switch"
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
              Instant floating preview when pressing {settings.quickLookShortcut} on a .md file.
            </p>
            <div className="settings-group-label">ACTIVATION SHORTCUT</div>
            <span className="rh-keycap">{settings.quickLookShortcut}</span>
            <p className="settings-footnote" style={{ marginTop: 18 }}>
              Press Esc to close Quick Look, or Enter to open the file in the editor.
            </p>
          </div>
        )}

        {settingsSection === "appearance" && (
          <div>
            <h1 className="settings-heading">Appearance</h1>
            <p className="settings-subheading">
              RH Navy workspace chrome with selectable light or dark GitHub preview paper.
            </p>
            <div className="settings-group-label">PREVIEW PAPER THEME</div>
            <div className="rh-segment" style={{ width: 220 }}>
              <button
                type="button"
                className={`rh-segment-btn ${
                  settings.previewTheme === "light" ? "rh-segment-btn--active" : ""
                }`}
                onClick={() => updateSettings({ previewTheme: "light" })}
              >
                GitHub Light
              </button>
              <button
                type="button"
                className={`rh-segment-btn ${
                  settings.previewTheme === "dark" ? "rh-segment-btn--active" : ""
                }`}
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
              Keyboard navigation across RMD editor and Quick Look windows.
            </p>
            <div className="shortcuts-table">
              <div className="shortcuts-row">
                <span>Quick Look</span>
                <span className="rh-keycap">{settings.quickLookShortcut}</span>
              </div>
              <div className="shortcuts-row">
                <span>Switch to Split preview</span>
                <span className="rh-keycap" style={{ minWidth: 130 }}>Ctrl+Shift+V</span>
              </div>
              <div className="shortcuts-row">
                <span>Open file</span>
                <span className="rh-keycap">Ctrl+O</span>
              </div>
              <div className="shortcuts-row">
                <span>Save file</span>
                <span className="rh-keycap">Ctrl+S</span>
              </div>
              <div className="shortcuts-row">
                <span>Open Settings</span>
                <span className="rh-keycap">Ctrl+,</span>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

import { useEffect, useState } from "react";
import rmdMarkUrl from "../assets/rmd-mark.svg";
import { EditorMode, useAppState } from "../state/appStore";
import { formatShortcutEvent, startShortcutRecording } from "../lib/shortcuts";
import { detectDesktopPlatform } from "../lib/bridge";
import { quickLookEntryHint } from "../lib/quicklook";

const VIEW_MODES: { id: EditorMode; label: string }[] = [
  { id: "read", label: "Read" },
  { id: "write", label: "Write" },
  { id: "split", label: "Split" },
  { id: "code", label: "Code" },
];

export function SetupScreen() {
  const { settings, updateSettings, completeSetup } = useAppState();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [capturingShortcut, setCapturingShortcut] = useState(false);

  useEffect(() => {
    if (!capturingShortcut) return;
    // #187: match the settings recorder — capture first and let no app action run.
    const stopRecording = startShortcutRecording();
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
      const label = formatShortcutEvent(e);
      updateSettings({ quickLookShortcut: label });
      setCapturingShortcut(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      stopRecording();
    };
  }, [capturingShortcut, updateSettings]);

  const finishSetup = () => {
    completeSetup();
  };

  return (
    <div className="setup-canvas">
      <div className="setup-card">
        <div className="setup-header">
          <img src={rmdMarkUrl} alt="RMD" className="setup-mark" />
          <div>
            <h1 className="setup-title">Welcome to RMD</h1>
            <p className="setup-subtitle">Set it up once — it takes under a minute.</p>
          </div>
        </div>

        <div className="setup-steps">
          <button
            type="button"
            className={`setup-step ${step === 1 ? "setup-step--active" : "setup-step--done"}`}
            onClick={() => setStep(1)}
          >
            <span className="setup-step-badge">1</span>
            <span>Make it yours</span>
          </button>
          <button
            type="button"
            className={`setup-step ${step === 2 ? "setup-step--active" : step > 2 ? "setup-step--done" : ""}`}
            onClick={() => setStep(2)}
          >
            <span className="setup-step-badge">2</span>
            <span>Shortcuts</span>
          </button>
          <button
            type="button"
            className={`setup-step ${step === 3 ? "setup-step--active" : ""}`}
            onClick={() => setStep(3)}
          >
            <span className="setup-step-badge">3</span>
            <span>Done</span>
          </button>
        </div>

        {step === 1 && (
          <div>
            <div className="setup-section-label">YOUR DETAILS</div>
            <div className="setup-grid-2">
              <div>
                <label className="setup-field-label" htmlFor="setup-name">
                  Name
                </label>
                <input
                  id="setup-name"
                  className="rh-input"
                  value={settings.userName}
                  onChange={(e) => updateSettings({ userName: e.target.value })}
                />
              </div>
              <div>
                <label className="setup-field-label" htmlFor="setup-workspace">
                  Workspace folder
                </label>
                <input
                  id="setup-workspace"
                  className="rh-input rh-input--mono"
                  value={settings.workspaceFolder}
                  onChange={(e) => updateSettings({ workspaceFolder: e.target.value })}
                />
              </div>
            </div>

            <div className="setup-section-label">DEFAULT VIEW — how files open</div>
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

            <div className="setup-section-label">QUICK LOOK SHORTCUT</div>
            <div className="setup-shortcut-row">
              <div className="setup-shortcut-left">
                <span className="rh-keycap">
                  {capturingShortcut ? "Press key…" : settings.quickLookShortcut}
                </span>
                <span className="setup-helper-text">
                  {quickLookEntryHint(detectDesktopPlatform()).replace(/`/g, "")}
                </span>
              </div>
              <button
                type="button"
                className="rh-btn rh-btn--ghost"
                style={{ minWidth: 120, height: 32 }}
                onClick={() => setCapturingShortcut((prev) => !prev)}
              >
                {capturingShortcut ? "Cancel" : "Change"}
              </button>
            </div>

            <div className="setup-section-label">MAKE IT YOURS</div>
            <div className="setup-toggle-list">
              <div className="setup-toggle-row">
                {/* TODO(issue): Register .md file association on Windows/macOS/Linux */}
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
              <div className="setup-toggle-row">
                {/* TODO(issue): Keep background tray process active for instant Quick Look */}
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
              <div className="setup-toggle-row">
                {/* TODO(issue): Register OS login autostart preference */}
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
          </div>
        )}

        {step === 2 && (
          <div>
            <div className="setup-section-label">ESSENTIAL SHORTCUTS</div>
            <div className="shortcuts-table">
              <div className="shortcuts-row">
                <span>Quick Look preview</span>
                <span className="rh-keycap">{settings.shortcuts.quickLook}</span>
              </div>
              <div className="shortcuts-row">
                <span>Switch to Split live preview</span>
                <span className="rh-keycap" style={{ minWidth: 130 }}>
                  {settings.shortcuts.modeSplit}
                </span>
              </div>
              <div className="shortcuts-row">
                <span>Open file</span>
                <span className="rh-keycap">{settings.shortcuts.openFile}</span>
              </div>
              <div className="shortcuts-row">
                <span>Save current file</span>
                <span className="rh-keycap">{settings.shortcuts.save}</span>
              </div>
            </div>
          </div>
        )}

        {step === 3 && (
          <div style={{ paddingTop: 24 }}>
            <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>You&apos;re all set, {settings.userName || "friend"}.</h2>
            <p className="setup-subtitle" style={{ lineHeight: 1.6 }}>
              RMD opens files in <strong>{settings.defaultView}</strong> mode, watches{" "}
              <code style={{ fontFamily: "var(--font-mono)" }}>{settings.workspaceFolder}</code>,
              and makes no network calls by default.
            </p>
          </div>
        )}

        <div className="setup-footer">
          <button type="button" className="setup-skip-btn" onClick={finishSetup}>
            Skip for now
          </button>
          <div style={{ display: "flex", gap: 10 }}>
            {step < 3 && (
              <button
                type="button"
                className="rh-btn rh-btn--ghost"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
              >
                Next step
              </button>
            )}
            <button
              type="button"
              className="rh-btn rh-btn--primary"
              style={{ minWidth: 188, height: 38 }}
              onClick={finishSetup}
            >
              Start using RMD
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

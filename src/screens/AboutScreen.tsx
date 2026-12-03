import { useState } from "react";
import rmdMarkUrl from "../assets/rmd-mark.svg";
import { openExternalUrl } from "../lib/bridge";
import { SettingsSection, useAppState } from "../state/appStore";

const NAV_ITEMS: { id: SettingsSection; label: string }[] = [
  { id: "general", label: "General" },
  { id: "editor", label: "Editor" },
  { id: "quicklook", label: "Quick Look" },
  { id: "appearance", label: "Appearance" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "about", label: "About" },
];

export function AboutScreen() {
  const { openSettingsAt, setScreen } = useAppState();
  const [updateStatus, setUpdateStatus] = useState("You're on the latest version.");

  const handleCheckUpdates = () => {
    // Zero-network policy: no automatic or outbound update checks in v0.1.
    setUpdateStatus("Offline build — update checks are disabled (zero network calls).");
  };

  return (
    <div className="editor-main">
      <aside className="settings-sidebar" style={{ width: 250, minWidth: 250 }}>
        <div className="sidebar-section-label">SETTINGS</div>
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`settings-nav-item ${
              item.id === "about" ? "settings-nav-item--active" : ""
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

      <section className="about-content">
        <img src={rmdMarkUrl} alt="RMD" className="about-logo-lg" />

        <div className="about-title-row">
          <h1 className="about-title">RMD</h1>
          <span className="about-version-pill">v0.1.0 · pre-alpha</span>
        </div>

        <p className="about-tagline">Markdown, designed.</p>
        <p className="about-desc">
          RMD is a fast, private Markdown editor and viewer. It opens any .md file instantly with
          Quick Look, renders it exactly like GitHub, and edits in four modes — Code, Write, Split
          and Read. It makes zero network calls: your files never leave your machine.
        </p>

        <div className="about-meta-card">
          <div className="about-meta-row">
            <span className="about-meta-key">Version</span>
            <span className="about-meta-val">0.1.0 (pre-alpha)</span>
          </div>
          <div className="about-meta-row">
            <span className="about-meta-key">License</span>
            <span className="about-meta-val">Apache-2.0 — free &amp; open source</span>
          </div>
          <div className="about-meta-row">
            <span className="about-meta-key">Platforms</span>
            <span className="about-meta-val">Windows · macOS · Linux</span>
          </div>
          <div className="about-meta-row">
            <span className="about-meta-key">Repository</span>
            <span className="about-meta-val about-meta-val--mono">github.com/RamezHany/RMD</span>
          </div>
        </div>

        <div className="about-update-row">
          <button type="button" className="about-update-btn" onClick={handleCheckUpdates}>
            Check for updates
          </button>
          <span className="about-update-status">{updateStatus}</span>
        </div>

        <div className="about-links-row">
          <button
            type="button"
            className="about-ext-link"
            onClick={() => void openExternalUrl("https://github.com/RamezHany/RMD")}
          >
            GitHub ↗
          </button>
          <button
            type="button"
            className="about-ext-link"
            onClick={() =>
              void openExternalUrl("https://github.com/RamezHany/RMD/blob/main/docs/SPEC.md")
            }
          >
            Documentation ↗
          </button>
          <button
            type="button"
            className="about-ext-link"
            onClick={() => void openExternalUrl("https://github.com/RamezHany/RMD/issues")}
          >
            Report an issue ↗
          </button>
        </div>

        <div className="about-footer-divider" />
        <p className="about-credit-title">Designed &amp; built by Ramez Hany</p>
        <p className="about-credit-sub">
          © 2026 Ramez Hany · Released under the Apache-2.0 license · Made with Rust &amp; Tauri
        </p>
      </section>
    </div>
  );
}

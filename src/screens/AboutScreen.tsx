import rmdMarkUrl from "../assets/rmd-mark.svg";
import { confirmAndOpenExternalUrl } from "../lib/bridge";
import { SettingsSection, useAppState } from "../state/appStore";
import {
  useUpdateCheck,
  type AvailableUpdate,
  type UpdateCheckStatus,
} from "../state/updateCheck";

const NAV_ITEMS: { id: SettingsSection; label: string }[] = [
  { id: "general", label: "General" },
  { id: "editor", label: "Editor" },
  { id: "quicklook", label: "Quick Look" },
  { id: "appearance", label: "Appearance" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "about", label: "About" },
];

function aboutStatusLine(
  enabled: boolean,
  status: UpdateCheckStatus,
  available: AvailableUpdate | null
): string {
  const version = `v${__RMD_VERSION__}`;
  if (!enabled) return `${version} · offline — update checks are off (zero network calls)`;
  switch (status) {
    case "checking":
      return `${version} · checking for updates…`;
    case "available":
      return `${version} · v${available?.version ?? ""} is available`;
    case "current":
      return `${version} · you're up to date`;
    case "error":
      return `${version} · update check unavailable — RMD will retry`;
    default:
      return `${version} · automatic update checks are on`;
  }
}

export function AboutScreen() {
  const { openSettingsAt, setScreen, settings } = useAppState();
  const { status, available } = useUpdateCheck();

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
          <span className="about-version-pill">v{__RMD_VERSION__}</span>
        </div>

        <p className="about-tagline">Markdown, designed.</p>
        <p className="about-desc">
          RMD is a fast, private Markdown editor and viewer. It opens any .md file instantly with
          Quick Look, renders it exactly like GitHub, and edits in four modes — Code, Write, Split
          and Read. By default it makes no network calls at all. If you enable automatic update
          checks, the only request goes to GitHub's releases API; your files never leave your machine.
        </p>

        <div className="about-meta-card">
          <div className="about-meta-row">
            <span className="about-meta-key">Version</span>
            <span className="about-meta-val">{__RMD_VERSION__}</span>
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
          <span className="about-update-status">
            {aboutStatusLine(settings.checkForUpdates, status, available)}
          </span>
          {settings.checkForUpdates && status === "available" && available && (
            <button
              type="button"
              className="about-update-btn"
              onClick={() => void confirmAndOpenExternalUrl(available.releaseUrl)}
            >
              View release ↗
            </button>
          )}
        </div>

        <div className="about-links-row">
          <button
            type="button"
            className="about-ext-link"
            onClick={() => void confirmAndOpenExternalUrl("https://github.com/RamezHany/RMD")}
          >
            GitHub ↗
          </button>
          <button
            type="button"
            className="about-ext-link"
            onClick={() =>
              void confirmAndOpenExternalUrl(
                "https://github.com/RamezHany/RMD/blob/main/docs/SPEC.md"
              )
            }
          >
            Documentation ↗
          </button>
          <button
            type="button"
            className="about-ext-link"
            onClick={() =>
              void confirmAndOpenExternalUrl("https://github.com/RamezHany/RMD/issues")
            }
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

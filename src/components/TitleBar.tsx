import { startTransition, useEffect, useRef, useState } from "react";
import rmdMarkUrl from "../assets/rmd-mark.svg";
import {
  SnapZone,
  detectDesktopPlatform,
  effectivePreviewTheme,
  exportHtml,
  isWindowMaximized,
  listenForWindowResize,
  performWindowAction,
  printDocument,
  snapWindow,
} from "../lib/bridge";
import { EditorMode, useAppState } from "../state/appStore";

const MODES: { id: EditorMode; label: string }[] = [
  { id: "code", label: "Code" },
  { id: "write", label: "Write" },
  { id: "split", label: "Split" },
  { id: "read", label: "Read" },
];

const SNAP_ZONES: { zone: SnapZone; label: string }[] = [
  { zone: "left", label: "Snap left" },
  { zone: "right", label: "Snap right" },
  { zone: "top-left", label: "Snap top left" },
  { zone: "top-right", label: "Snap top right" },
  { zone: "bottom-left", label: "Snap bottom left" },
  { zone: "bottom-right", label: "Snap bottom right" },
  { zone: "maximize", label: "Maximize" },
];

export function TitleBar() {
  const {
    screen,
    setScreen,
    editorMode,
    setEditorMode,
    tabs,
    activeTabId,
    selectTab,
    closeTab,
    openLocalFilePicker,
    openFolderPicker,
    createUntitledFile,
    saveActiveFile,
    saveActiveFileAs,
    openQuickLook,
    toggleSidebar,
    openSettingsAt,
    settings,
    recentFiles,
    openRecentFile,
    activeTab,
    renderedHtml,
  } = useAppState();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [tabScroll, setTabScroll] = useState({ start: true, end: true });
  const [maximized, setMaximized] = useState(false);
  const [snapFlyoutOpen, setSnapFlyoutOpen] = useState(false);
  const snapLeaveTimer = useRef<number | null>(null);
  const platform = detectDesktopPlatform();
  const useTrafficLights = platform === "macos";

  const openSnapFlyout = () => {
    if (snapLeaveTimer.current != null) {
      window.clearTimeout(snapLeaveTimer.current);
      snapLeaveTimer.current = null;
    }
    setSnapFlyoutOpen(true);
  };

  const scheduleCloseSnapFlyout = () => {
    if (snapLeaveTimer.current != null) window.clearTimeout(snapLeaveTimer.current);
    // Short delay so the pointer can move from the maximize button into the flyout.
    snapLeaveTimer.current = window.setTimeout(() => {
      setSnapFlyoutOpen(false);
      snapLeaveTimer.current = null;
    }, 120);
  };

  useEffect(() => {
    return () => {
      if (snapLeaveTimer.current != null) window.clearTimeout(snapLeaveTimer.current);
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const refresh = () => void isWindowMaximized().then((value) => !disposed && setMaximized(value));
    refresh();
    void listenForWindowResize(refresh).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, []);

  const showBrandMark = screen !== "setup" && screen !== "settings" && screen !== "about" && screen !== "welcome";
  const showTabs = screen === "editor" || screen === "settings";
  const showModeSwitcher = screen === "editor";
  const isAbout = screen === "about";

  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const update = () =>
      setTabScroll({
        start: el.scrollLeft <= 1,
        end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1,
      });
    update();
    el.addEventListener("scroll", update);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [tabs.length, screen]);

  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!active) return;
    const strip = el.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < strip.left) el.scrollLeft -= strip.left - tab.left + 8;
    else if (tab.right > strip.right) el.scrollLeft += tab.right - strip.right + 8;
  }, [activeTabId, tabs.length, screen]);

  return (
    <header className={`titlebar ${useTrafficLights ? "" : "titlebar--win"}`}>
      <div className="titlebar-left" ref={menuRef}>
        {useTrafficLights && (
          <div className="traffic-lights">
            <button
              type="button"
              className="traffic-dot traffic-dot--close"
              aria-label="Close"
              title="Close"
              onClick={() => performWindowAction("close")}
            />
            <button
              type="button"
              className="traffic-dot traffic-dot--minimize"
              aria-label="Minimize"
              title="Minimize"
              onClick={() => performWindowAction("minimize")}
            />
            <button
              type="button"
              className="traffic-dot traffic-dot--maximize"
              aria-label="Maximize"
              title="Maximize"
              onClick={() => performWindowAction("maximize")}
            />
          </div>
        )}

        <button
          type="button"
          className="brand-button"
          onClick={() => setMenuOpen((prev) => !prev)}
          title="RMD Menu"
        >
          {showBrandMark && <img src={rmdMarkUrl} alt="RMD" className="brand-mark-sm" />}
        </button>

        {menuOpen && (
          <div className="app-menu-dropdown" role="menu">
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                void openLocalFilePicker();
              }}
            >
              <span>Open File…</span>
              <span className="app-menu-shortcut">Ctrl+O</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                void openFolderPicker();
              }}
            >
              <span>Open Folder…</span>
              <span className="app-menu-shortcut">Ctrl+Shift+O</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                createUntitledFile();
              }}
            >
              <span>New Markdown File</span>
              <span className="app-menu-shortcut">Ctrl+N</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                void saveActiveFile();
              }}
            >
              <span>Save</span>
              <span className="app-menu-shortcut">Ctrl+S</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                void saveActiveFileAs();
              }}
            >
              <span>Save As…</span>
              <span className="app-menu-shortcut">Ctrl+Shift+S</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                void printDocument(renderedHtml, effectivePreviewTheme());
              }}
            >
              <span>Print / Export PDF…</span>
              <span className="app-menu-shortcut">Ctrl+P</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                void exportHtml(
                  renderedHtml,
                  effectivePreviewTheme(),
                  activeTab?.name ?? "document.md"
                );
              }}
            >
              <span>Export HTML…</span>
            </button>
            <div className="app-menu-divider" />
            <div className="app-menu-group-label">
              Open Recent
            </div>
            {recentFiles.length === 0 ? (
              <div className="app-menu-item app-menu-item--disabled" aria-disabled="true">
                No recent files
              </div>
            ) : (
              recentFiles.slice(0, 8).map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  className="app-menu-item app-menu-item--recent"
                  aria-label={`Open recent file ${entry.name}`}
                  title={entry.path}
                  onClick={() => {
                    setMenuOpen(false);
                    void openRecentFile(entry);
                  }}
                >
                  <span>{entry.name}</span>
                  <span className="app-menu-shortcut">{entry.displayPath}</span>
                </button>
              ))
            )}
            <div className="app-menu-divider" />
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                openQuickLook();
              }}
            >
              <span>Quick Look</span>
              <span className="app-menu-shortcut">{settings.shortcuts.quickLook}</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                setScreen("welcome");
              }}
            >
              <span>Welcome Screen</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                setScreen("setup");
              }}
            >
              <span>First-Run Setup</span>
            </button>
            <div className="app-menu-divider" />
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                openSettingsAt("general");
              }}
            >
              <span>Settings</span>
              <span className="app-menu-shortcut">Ctrl+,</span>
            </button>
            <button
              type="button"
              className="app-menu-item"
              onClick={() => {
                setMenuOpen(false);
                openSettingsAt("about");
              }}
            >
              <span>About RMD (v{__RMD_VERSION__})</span>
            </button>
          </div>
        )}

        {showTabs && (
          <div className="tab-strip-wrap">
            {!tabScroll.start && (
              <button
                type="button"
                className="tab-scroll-btn"
                aria-label="Scroll tabs left"
                onClick={() => tabsRef.current?.scrollBy({ left: -220, behavior: "smooth" })}
              >
                ‹
              </button>
            )}
            <div className="titlebar-tabs" role="tablist" ref={tabsRef}>
              {(screen === "settings" ? tabs.slice(0, 1) : tabs).map((tab) => {
                const isActive = tab.id === activeTabId;
                const isDirty = tab.content !== tab.savedContent;
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    aria-selected={isActive}
                    className={`tab-item ${isActive ? "tab-item--active" : ""}`}
                    onClick={() => selectTab(tab.id)}
                  >
                    {isDirty && <span className="tab-dirty-dot" title="Unsaved changes" />}
                    <span dir="auto" className="bidi-isolate" title={tab.name}>
                      {tab.name}
                    </span>
                    <button
                      type="button"
                      className="tab-close"
                      aria-label={`Close ${tab.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeTab(tab.id);
                      }}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
              {screen === "editor" && (
                <button
                  type="button"
                  className="tab-add-btn"
                  title="New file"
                  onClick={createUntitledFile}
                >
                  +
                </button>
              )}
            </div>
            {!tabScroll.end && (
              <button
                type="button"
                className="tab-scroll-btn"
                aria-label="Scroll tabs right"
                onClick={() => tabsRef.current?.scrollBy({ left: 220, behavior: "smooth" })}
              >
                ›
              </button>
            )}
          </div>
        )}
      </div>

      {/* Drag only this spacer so icon buttons keep receiving clicks on Windows. */}
      <div className="titlebar-drag" data-tauri-drag-region aria-hidden="true" />

      <div className="titlebar-right">
        {showModeSwitcher && (
          <div className="mode-switcher" role="group" aria-label="Editor mode">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`mode-btn ${editorMode === m.id ? "mode-btn--active" : ""}`}
                aria-pressed={editorMode === m.id}
                onClick={() => startTransition(() => setEditorMode(m.id))}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}

        {isAbout ? (
          <nav className="about-top-nav" aria-label="Settings quick navigation">
            <button
              type="button"
              className="about-top-link"
              onClick={() => openSettingsAt("general")}
            >
              General
            </button>
            <button
              type="button"
              className="about-top-link"
              onClick={() => openSettingsAt("editor")}
            >
              Editor
            </button>
            <button
              type="button"
              className="about-top-link"
              onClick={() => openSettingsAt("appearance")}
            >
              Appearance
            </button>
            <button
              type="button"
              className="about-top-link about-top-link--active"
              onClick={() => openSettingsAt("about")}
            >
              About
            </button>
          </nav>
        ) : (
          <>
            {screen === "editor" && (
              <>
                <button
                  type="button"
                  className="icon-action-btn"
                  title={
                    settings.sidebarOpen
                      ? "Close sidebar (Ctrl+B)"
                      : "Open sidebar (Ctrl+B)"
                  }
                  aria-label={settings.sidebarOpen ? "Close sidebar" : "Open sidebar"}
                  aria-pressed={settings.sidebarOpen}
                  onClick={toggleSidebar}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <path d="M9 4v16" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="icon-action-btn"
                  aria-label={
                    activeTab
                      ? `Quick Look (${settings.shortcuts.quickLook})`
                      : "Quick Look (open a file first)"
                  }
                  title={
                    activeTab
                      ? `Quick Look (${settings.shortcuts.quickLook})`
                      : "Open a Markdown file first, then use Quick Look"
                  }
                  disabled={!activeTab}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (activeTab) openQuickLook();
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="icon-action-btn"
                  aria-label="Settings"
                  title="Settings"
                  onClick={() => openSettingsAt("general")}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                </button>
              </>
            )}
            <button
              type="button"
              className="version-pill"
              title={`About RMD v${__RMD_VERSION__}`}
              onClick={() => openSettingsAt("about")}
            >
              v{__RMD_VERSION__} · No AI
            </button>
          </>
        )}
        {!useTrafficLights && (
          <div className="caption-controls">
            <button
              type="button"
              className="caption-btn"
              aria-label="Minimize"
              title="Minimize"
              onClick={() => performWindowAction("minimize")}
            >
              ─
            </button>
            <div
              className={`caption-maximize-wrap${snapFlyoutOpen ? " caption-maximize-wrap--flyout-open" : ""}`}
              onMouseEnter={platform === "windows" ? openSnapFlyout : undefined}
              onMouseLeave={platform === "windows" ? scheduleCloseSnapFlyout : undefined}
            >
              <button
                type="button"
                className="caption-btn"
                aria-label={maximized ? "Restore down" : "Maximize"}
                title={maximized ? "Restore down" : "Maximize"}
                onClick={() => {
                  setSnapFlyoutOpen(false);
                  void performWindowAction("maximize");
                }}
              >
                {maximized ? "❐" : "□"}
              </button>
              {platform === "windows" && snapFlyoutOpen && (
                <div className="snap-flyout" role="group" aria-label="Snap layouts">
                  {SNAP_ZONES.map(({ zone, label }) => (
                    <button
                      key={zone}
                      type="button"
                      className={`snap-tile snap-tile--${zone}`}
                      aria-label={label}
                      title={label}
                      onClick={() => {
                        setSnapFlyoutOpen(false);
                        void snapWindow(zone);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              className="caption-btn caption-btn--close"
              aria-label="Close"
              title="Close"
              onClick={() => performWindowAction("close")}
            >
              ✕
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

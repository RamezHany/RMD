import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { WorkspaceFileNode } from "../data/sampleWorkspace";
import {
  DEFAULT_PERSISTED_SETTINGS,
  FileWatcherEvent,
  HeadingItem,
  LaunchTarget,
  PersistedAppSettings,
  RecentFileEntry,
  askSaveAsAfterFailure,
  confirmDiscardChanges,
  createMarkdownFile,
  getLaunchTarget,
  listWorkspaceFiles,
  listenForFileWatcherEvents,
  listenForLaunchTargets,
  loadAppSettings,
  openFileDialog,
  openFolderDialog,
  PREVIEW_CHUNK_LINES,
  readMarkdownFile,
  registerAssetRoots,
  registerRecentDocument,
  rememberRecentFile,
  renderMarkdown,
  saveAppSettings,
  setNativeTheme,
  listenForNativeThemeChange,
  saveFileDialog,
  saveMarkdownFile,
  setLaunchAtLogin,
  setMarkdownFileAssociation,
  showQuickLookWindow,
  watchOpenFiles,
} from "../lib/bridge";
import { DEFAULT_SHORTCUTS, ShortcutMap, mergeShortcuts } from "../lib/shortcuts";
import { applyWatcherReload } from "./watcherReload";

// The persisted shape in bridge.ts is being refactored in parallel. Extend it
// locally: the update flag round-trips because the normalizer spreads all
// keys from the loaded settings object.
type PersistedSettingsWithUpdates = PersistedAppSettings & { checkForUpdates?: boolean };

export type AppScreen = "editor" | "welcome" | "setup" | "settings" | "about";
export type EditorMode = "code" | "write" | "split" | "read";
export type SettingsSection = "general" | "editor" | "quicklook" | "appearance" | "shortcuts" | "about";

export interface OpenDocumentTab {
  id: string;
  name: string;
  path: string;
  displayPath: string;
  content: string;
  savedContent: string;
  updatedAgo: string;
  readOnly: boolean;
}

export interface RmdSettings {
  userName: string;
  workspaceFolder: string;
  defaultView: EditorMode;
  quickLookShortcut: string;
  setDefaultAppForMd: boolean;
  runInBackground: boolean;
  launchAtLogin: boolean;
  previewTheme: "light" | "dark" | "system";
  sidebarOpen: boolean;
  editorFontSize: number;
  tabSize: number;
  wordWrap: boolean;
  lineNumbers: boolean;
  autosave: boolean;
  checkForUpdates: boolean;
  shortcuts: ShortcutMap;
}

export interface CursorPosition {
  line: number;
  col: number;
  lineCount: number;
}

export interface FileConflictState {
  tabId: string;
  path: string;
  name: string;
  kind: "Modified" | "Removed";
}

interface AppStateContextValue {
  screen: AppScreen;
  setScreen: (screen: AppScreen) => void;
  editorMode: EditorMode;
  setEditorMode: (mode: EditorMode) => void;
  settingsSection: SettingsSection;
  setSettingsSection: (section: SettingsSection) => void;
  settings: RmdSettings;
  updateSettings: (patch: Partial<RmdSettings>) => void;
  toggleSidebar: () => void;
  setupCompleted: boolean;
  completeSetup: () => void;
  settingsReady: boolean;
  files: WorkspaceFileNode[];
  expandedDirs: Record<string, boolean>;
  toggleDir: (dirId: string) => void;
  tabs: OpenDocumentTab[];
  activeTabId: string | null;
  activeTab: OpenDocumentTab | null;
  selectTab: (tabId: string) => void;
  closeTab: (tabId: string, options?: { force?: boolean }) => Promise<void>;
  openWorkspaceFile: (file: WorkspaceFileNode) => void;
  openLocalFilePicker: () => Promise<void>;
  openFolderPicker: () => Promise<void>;
  openDroppedFile: (name: string, content: string, path?: string) => void;
  openPathFromDisk: (path: string) => Promise<void>;
  createUntitledFile: () => void;
  updateActiveContent: (content: string) => void;
  saveActiveFile: () => Promise<void>;
  saveActiveFileAs: () => Promise<void>;
  saveAllDirtyTabs: () => Promise<boolean>;
  recentFiles: RecentFileEntry[];
  openRecentFile: (entry: RecentFileEntry) => Promise<void>;
  renderedHtml: string;
  headings: HeadingItem[];
  wordCount: number;
  cursor: CursorPosition;
  setCursor: (cursor: CursorPosition) => void;
  activeHeadingId: string | null;
  setActiveHeadingId: (id: string | null) => void;
  readingProgress: number;
  setReadingProgress: (pct: number) => void;
  previewTruncated: boolean;
  previewRenderedLines: number;
  previewTotalLines: number;
  previewLoading: boolean;
  showMorePreview: () => void;
  quickLookFile: OpenDocumentTab | null;
  quickLookError: string | null;
  openQuickLook: (file?: WorkspaceFileNode) => void;
  closeQuickLook: () => void;
  openSettingsAt: (section: SettingsSection) => void;
  launchNotice: string | null;
  clearLaunchNotice: () => void;
  applyLaunchTarget: (target: LaunchTarget) => Promise<void>;
  fileConflict: FileConflictState | null;
  resolveFileConflict: (choice: "reload" | "keep") => Promise<void>;
  saveError: { tabId: string; message: string } | null;
  dismissSaveError: () => void;
  saveTabAs: (tabId: string) => Promise<boolean>;
}

const DEFAULT_SETTINGS: RmdSettings = {
  userName: DEFAULT_PERSISTED_SETTINGS.userName,
  workspaceFolder: DEFAULT_PERSISTED_SETTINGS.workspaceFolder,
  defaultView: DEFAULT_PERSISTED_SETTINGS.defaultView,
  quickLookShortcut: DEFAULT_PERSISTED_SETTINGS.quickLookShortcut,
  setDefaultAppForMd: DEFAULT_PERSISTED_SETTINGS.setDefaultAppForMd,
  runInBackground: DEFAULT_PERSISTED_SETTINGS.runInBackground,
  launchAtLogin: DEFAULT_PERSISTED_SETTINGS.launchAtLogin,
  previewTheme: DEFAULT_PERSISTED_SETTINGS.previewTheme,
  sidebarOpen: DEFAULT_PERSISTED_SETTINGS.sidebarOpen,
  editorFontSize: DEFAULT_PERSISTED_SETTINGS.editorFontSize,
  tabSize: DEFAULT_PERSISTED_SETTINGS.tabSize,
  wordWrap: DEFAULT_PERSISTED_SETTINGS.wordWrap,
  lineNumbers: DEFAULT_PERSISTED_SETTINGS.lineNumbers,
  autosave: DEFAULT_PERSISTED_SETTINGS.autosave,
  checkForUpdates: false,
  shortcuts: DEFAULT_SHORTCUTS,
};

function toRmdSettings(persisted: PersistedAppSettings): RmdSettings {
  const withUpdates = persisted as PersistedSettingsWithUpdates;
  return {
    userName: persisted.userName,
    workspaceFolder: persisted.workspaceFolder,
    defaultView: persisted.defaultView,
    quickLookShortcut: persisted.quickLookShortcut,
    setDefaultAppForMd: persisted.setDefaultAppForMd,
    runInBackground: persisted.runInBackground,
    launchAtLogin: persisted.launchAtLogin,
    previewTheme: persisted.previewTheme,
    sidebarOpen: persisted.sidebarOpen,
    editorFontSize: persisted.editorFontSize,
    tabSize: persisted.tabSize,
    wordWrap: persisted.wordWrap,
    lineNumbers: persisted.lineNumbers,
    autosave: persisted.autosave,
    checkForUpdates: withUpdates.checkForUpdates ?? false,
    shortcuts: mergeShortcuts({
      ...persisted.shortcuts,
      quickLook:
        persisted.shortcuts?.quickLook ||
        persisted.quickLookShortcut ||
        DEFAULT_SHORTCUTS.quickLook,
    }),
  };
}

function buildPersistedSettings(
  settings: RmdSettings,
  setupCompleted: boolean,
  recentFiles: RecentFileEntry[]
): PersistedAppSettings {
  return {
    ...settings,
    shortcuts: settings.shortcuts,
    setupCompleted,
    recentFiles,
  };
}

function urlForcesScreen(): boolean {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  const s = params.get("screen")?.toLowerCase();
  return Boolean(s);
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

type RustWorkspaceEntry = {
  name: string;
  path: string;
  is_dir: boolean;
  children: RustWorkspaceEntry[];
};

function mapWorkspaceEntries(entries: RustWorkspaceEntry[], parentDisplay = ""): WorkspaceFileNode[] {
  return entries.map((entry) => {
    const displayPath = parentDisplay || entry.path.replace(/\\/g, "/");
    return {
      id: entry.path,
      name: entry.name,
      path: entry.path,
      displayPath,
      isDir: entry.is_dir,
      children: entry.is_dir ? mapWorkspaceEntries(entry.children, entry.path.replace(/\\/g, "/")) : undefined,
      updatedAgo: "just now",
    };
  });
}

function getInitialRouteFromUrl(): {
  screen: AppScreen;
  mode: EditorMode;
  quickLook: boolean;
} {
  if (typeof window === "undefined") {
    return { screen: "editor", mode: "split", quickLook: false };
  }
  const params = new URLSearchParams(window.location.search);
  const s = params.get("screen")?.toLowerCase();
  if (s === "setup") return { screen: "setup", mode: "split", quickLook: false };
  if (s === "settings") return { screen: "settings", mode: "split", quickLook: false };
  if (s === "about") return { screen: "about", mode: "split", quickLook: false };
  if (s === "welcome") return { screen: "welcome", mode: "split", quickLook: false };
  if (s === "quicklook") return { screen: "editor", mode: "split", quickLook: true };
  if (s === "code" || s === "write" || s === "split" || s === "read") {
    return { screen: "editor", mode: s, quickLook: false };
  }
  return { screen: "editor", mode: "split", quickLook: false };
}

function isDirtyTab(tab: OpenDocumentTab): boolean {
  return tab.content !== tab.savedContent;
}

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const initialRoute = useMemo(() => getInitialRouteFromUrl(), []);

  const [screen, setScreen] = useState<AppScreen>(initialRoute.screen);
  const [editorMode, setEditorMode] = useState<EditorMode>(initialRoute.mode);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [settings, setSettings] = useState<RmdSettings>(DEFAULT_SETTINGS);
  const [setupCompleted, setSetupCompleted] = useState(false);
  const [settingsReady, setSettingsReady] = useState(false);
  const [files, setFiles] = useState<WorkspaceFileNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  const [launchHandled, setLaunchHandled] = useState(false);
  const [fileConflicts, setFileConflicts] = useState<Record<string, FileConflictState>>({});

  const setConflictForTab = useCallback((tabId: string, conflict: FileConflictState | null) => {
    setFileConflicts((prev) => {
      const next = { ...prev };
      if (conflict) next[tabId] = conflict;
      else delete next[tabId];
      return next;
    });
  }, []);
  const [saveError, setSaveError] = useState<{ tabId: string; message: string } | null>(null);

  const [tabs, setTabs] = useState<OpenDocumentTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [renderedHtml, setRenderedHtml] = useState<string>("");
  const [headings, setHeadings] = useState<HeadingItem[]>([]);
  const [wordCount, setWordCount] = useState<number>(0);
  const [cursor, setCursor] = useState<CursorPosition>({ line: 10, col: 24, lineCount: 24 });
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  // A document that fits on one screen is fully visible; progress starts at 100
  // and the preview corrects it for documents that actually scroll.
  const [readingProgress, setReadingProgress] = useState<number>(100);
  const [previewLineLimit, setPreviewLineLimit] = useState(PREVIEW_CHUNK_LINES);
  const [previewTruncated, setPreviewTruncated] = useState(false);
  const [previewRenderedLines, setPreviewRenderedLines] = useState(0);
  const [previewTotalLines, setPreviewTotalLines] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [quickLookFile, setQuickLookFile] = useState<OpenDocumentTab | null>(null);
  const [quickLookError, setQuickLookError] = useState<string | null>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId]
  );

  // Conflicts belong to a tab. Only the active tab's banner is shown, and
  // switching tabs never shows a warning for a different file.
  const fileConflict = activeTabId ? fileConflicts[activeTabId] ?? null : null;

  useEffect(() => {
    const apply = (theme: "light" | "dark") => {
      document.documentElement.setAttribute("data-preview-theme", theme);
    };
    void setNativeTheme(settings.previewTheme === "system" ? null : settings.previewTheme);

    if (settings.previewTheme !== "system") {
      apply(settings.previewTheme);
      return;
    }

    // Follow the OS immediately, then react to live Windows theme changes.
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    apply(media.matches ? "dark" : "light");
    const onMediaChange = (event: MediaQueryListEvent) => apply(event.matches ? "dark" : "light");
    media.addEventListener("change", onMediaChange);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForNativeThemeChange((theme) => {
      if (!disposed) apply(theme);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      media.removeEventListener("change", onMediaChange);
      unlisten?.();
    };
  }, [settings.previewTheme]);

  const persistSettings = useCallback(
    (nextSettings: RmdSettings, nextSetupCompleted: boolean, nextRecent: RecentFileEntry[]) => {
      void saveAppSettings(buildPersistedSettings(nextSettings, nextSetupCompleted, nextRecent));
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [persisted, launch] = await Promise.all([loadAppSettings(), getLaunchTarget()]);
      if (cancelled) return;

      const restored = toRmdSettings(persisted);
      setSettings(restored);
      setSetupCompleted(persisted.setupCompleted);
      setRecentFiles(persisted.recentFiles);
      setEditorMode(persisted.defaultView);

      const hasCliTarget = launch.kind !== "none";
      if (!urlForcesScreen()) {
        if (!persisted.setupCompleted && !hasCliTarget) {
          setScreen("setup");
        } else if (initialRoute.screen === "setup" && persisted.setupCompleted) {
          setScreen("editor");
        } else if (!hasCliTarget) {
          // Load the real configured workspace instead of showing demo data.
          if (restored.workspaceFolder.trim()) {
            try {
              await registerAssetRoots([restored.workspaceFolder]);
              const entries = (await listWorkspaceFiles(restored.workspaceFolder)) as RustWorkspaceEntry[];
              if (cancelled) return;
              setFiles(mapWorkspaceEntries(entries, restored.workspaceFolder.replace(/\\/g, "/")));
              setExpandedDirs({});
              setScreen("editor");
            } catch {
              setFiles([]);
              setScreen("welcome");
            }
          } else {
            setScreen("welcome");
          }
        }
      }

      setSettingsReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [initialRoute.screen]);

  useEffect(() => {
    setPreviewLineLimit(PREVIEW_CHUNK_LINES);
    setActiveHeadingId(null);
  }, [activeTab?.id]);

  useEffect(() => {
    let cancelled = false;
    const content = activeTab?.content ?? "";
    // #194: drop render-derived state before each run so a failure or a tab
    // switch can never leave stale outline/truncation data on screen.
    setRenderedHtml("");
    setHeadings([]);
    setWordCount(0);
    setPreviewTruncated(false);
    setPreviewRenderedLines(0);
    setPreviewTotalLines(0);
    // Debounce the Rust render so fast typing does not re-render a 1 MB document
    // on every keystroke. Large files get a longer pause than normal notes.
    const delay = content.length > 200_000 ? 250 : 60;
    setPreviewLoading(true);
    const handle = window.setTimeout(() => {
      void renderMarkdown(content, activeTab?.path, previewLineLimit)
        .then((result) => {
          if (cancelled) return;
          setRenderedHtml(result.html);
          setHeadings(result.headings);
          setWordCount(result.word_count);
          setPreviewTruncated(result.truncated);
          setPreviewRenderedLines(result.rendered_lines);
          setPreviewTotalLines(result.total_lines);
          if (result.headings.length > 0 && !activeHeadingId) {
            setActiveHeadingId(result.headings[0].id);
          }
        })
        .catch(() => {
          if (cancelled) return;
          setRenderedHtml("");
          setHeadings([]);
          setWordCount(0);
          setPreviewTruncated(false);
          setPreviewRenderedLines(0);
          setPreviewTotalLines(0);
          setActiveHeadingId(null);
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [activeTab?.content, activeTab?.path, previewLineLimit]);

  const showMorePreview = useCallback(() => {
    setPreviewLineLimit((prev) => prev + PREVIEW_CHUNK_LINES);
  }, []);

  // #196: keep state updaters pure so StrictMode double-invocation cannot
  // duplicate IPC/OS side effects. Compute the next value from a ref instead.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const updateSettings = useCallback(
    (patch: Partial<RmdSettings>) => {
      const prev = settingsRef.current;
      const next = { ...prev, ...patch };
      if (patch.shortcuts) {
        next.shortcuts = mergeShortcuts(patch.shortcuts);
        if (patch.shortcuts.quickLook) {
          next.quickLookShortcut = patch.shortcuts.quickLook;
        }
      }
      if (patch.quickLookShortcut && !patch.shortcuts) {
        next.shortcuts = {
          ...next.shortcuts,
          quickLook: patch.quickLookShortcut,
        };
      }
      settingsRef.current = next;
      setSettings(next);
      if (typeof patch.launchAtLogin === "boolean") {
        void setLaunchAtLogin(patch.launchAtLogin);
      }
      if (typeof patch.setDefaultAppForMd === "boolean") {
        void setMarkdownFileAssociation(patch.setDefaultAppForMd);
      }
      persistSettings(next, setupCompleted, recentFiles);
    },
    [persistSettings, recentFiles, setupCompleted]
  );

  const toggleSidebar = useCallback(() => {
    const next = { ...settingsRef.current, sidebarOpen: !settingsRef.current.sidebarOpen };
    settingsRef.current = next;
    setSettings(next);
    persistSettings(next, setupCompleted, recentFiles);
  }, [persistSettings, setupCompleted, recentFiles]);

  const completeSetup = useCallback(() => {
    setSetupCompleted(true);
    setEditorMode(settings.defaultView);
    setScreen("editor");
    persistSettings(settings, true, recentFiles);
  }, [persistSettings, recentFiles, settings]);

  const filesRef = useRef(files);
  filesRef.current = files;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const loadWorkspaceIntoState = useCallback((folder: string, entries: RustWorkspaceEntry[]) => {
    setFiles(mapWorkspaceEntries(entries, folder.replace(/\\/g, "/")));
    setExpandedDirs({});
  }, []);

  const loadFolderTree = useCallback(
    async (folder: string) => {
      await registerAssetRoots([folder]);
      const entries = (await listWorkspaceFiles(folder)) as RustWorkspaceEntry[];
      loadWorkspaceIntoState(folder, entries);
      updateSettings({ workspaceFolder: folder });
      setScreen("editor");
    },
    [loadWorkspaceIntoState, updateSettings]
  );

  /** If no folder has been loaded yet, show the opened file's own folder. */
  const ensureWorkspaceForFile = useCallback(
    async (path: string) => {
      if (filesRef.current.length > 0) return;
      const normalized = path.replace(/\\/g, "/");
      const separator = normalized.lastIndexOf("/");
      if (separator <= 0) return;
      const folder = normalized.slice(0, separator);
      try {
        await registerAssetRoots([folder]);
        const entries = (await listWorkspaceFiles(folder)) as RustWorkspaceEntry[];
        loadWorkspaceIntoState(folder, entries);
        updateSettings({ workspaceFolder: folder });
      } catch {
        // Untitled or virtual paths have no folder to list.
      }
    },
    [loadWorkspaceIntoState, updateSettings]
  );

  const trackRecent = useCallback(
    (path: string, name?: string) => {
      if (path.startsWith("sample://") || path.startsWith("untitled://")) {
        return recentFiles;
      }
      const entry: RecentFileEntry = {
        path,
        name: name ?? (path.replace(/\\/g, "/").split("/").pop() || path),
        displayPath: path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || path,
        openedAt: Date.now(),
      };
      const next = [entry, ...recentFiles.filter((item) => item.path !== path)].slice(0, 8);
      setRecentFiles(next);
      persistSettings(settings, setupCompleted, next);
      // Keep browser-fallback recent list in sync for non-Tauri previews.
      rememberRecentFile(path, name);
      void registerRecentDocument(path);
      return next;
    },
    [persistSettings, recentFiles, settings, setupCompleted]
  );

  const toggleDir = useCallback((dirId: string) => {
    setExpandedDirs((prev) => ({ ...prev, [dirId]: !prev[dirId] }));
  }, []);

  const selectTab = useCallback((tabId: string) => {
    setActiveTabId(tabId);
    setScreen("editor");
  }, []);

  const closeTab = useCallback(
    async (tabId: string, options?: { force?: boolean }) => {
      const target = tabs.find((tab) => tab.id === tabId);
      if (!options?.force && target && isDirtyTab(target)) {
        const discard = await confirmDiscardChanges(target.name);
        if (!discard) return;
      }
      setConflictForTab(tabId, null);
      setTabs((prev) => {
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          if (next.length > 0) {
            setActiveTabId(next[next.length - 1].id);
          } else {
            setActiveTabId(null);
            setScreen("welcome");
          }
        }
        return next;
      });
    },
    [activeTabId, tabs, setConflictForTab]
  );

  const upsertTab = useCallback((tab: OpenDocumentTab) => {
    setTabs((prev) => {
      const existing = prev.find((item) => item.path === tab.path || item.id === tab.id);
      if (existing) {
        return prev.map((item) => (item.id === existing.id ? { ...tab, id: existing.id } : item));
      }
      return [...prev, tab];
    });
    setActiveTabId(tab.id);
    setScreen("editor");
  }, []);

  const openWorkspaceFile = useCallback(
    (file: WorkspaceFileNode) => {
      if (file.isDir) return;
      if (file.content != null) {
        upsertTab({
          id: file.id,
          name: file.name,
          path: file.path,
          displayPath: file.displayPath,
          content: file.content,
          savedContent: file.content,
          updatedAgo: file.updatedAgo ?? "just now",
          readOnly: false,
        });
        if (!file.path.startsWith("sample://")) {
          trackRecent(file.path, file.name);
        }
        return;
      }
      void readMarkdownFile(file.path).then((opened) => {
        upsertTab({
          id: opened.path,
          name: opened.name,
          path: opened.path,
          displayPath: file.displayPath,
          content: opened.content,
          savedContent: opened.content,
          updatedAgo: "just now",
          readOnly: opened.readOnly,
        });
        trackRecent(opened.path, opened.name);
        void ensureWorkspaceForFile(opened.path);
      });
    },
    [trackRecent, upsertTab, ensureWorkspaceForFile]
  );

  const openDroppedFile = useCallback(
    (name: string, content: string, path?: string) => {
      const resolvedPath = path ?? `untitled://${Date.now()}-${name}`;
      const id = resolvedPath;
      upsertTab({
        id,
        name,
        path: resolvedPath,
        displayPath: path ? path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || path : "local",
        content,
        savedContent: content,
        updatedAgo: "just now",
        readOnly: false,
      });
      if (path && !path.startsWith("untitled://")) {
        trackRecent(path, name);
      }
    },
    [trackRecent, upsertTab, ensureWorkspaceForFile]
  );

  const openPathFromDisk = useCallback(
    async (path: string) => {
      const opened = await readMarkdownFile(path);
      upsertTab({
        id: opened.path,
        name: opened.name,
        path: opened.path,
        displayPath: opened.path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || opened.path,
        content: opened.content,
        savedContent: opened.content,
        updatedAgo: "just now",
        readOnly: opened.readOnly,
      });
      trackRecent(opened.path, opened.name);
      void ensureWorkspaceForFile(opened.path);
    },
    [trackRecent, upsertTab, ensureWorkspaceForFile]
  );

  const openLocalFilePicker = useCallback(async () => {
    const opened = await openFileDialog();
    if (!opened) return;
    upsertTab({
      id: opened.path,
      name: opened.name,
      path: opened.path,
      displayPath: opened.path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || opened.path,
      content: opened.content,
      savedContent: opened.content,
      updatedAgo: "just now",
      readOnly: opened.readOnly,
    });
    trackRecent(opened.path, opened.name);
    void ensureWorkspaceForFile(opened.path);
  }, [trackRecent, upsertTab, ensureWorkspaceForFile]);

  const openFolderPicker = useCallback(async () => {
    const folder = await openFolderDialog();
    if (!folder) return;
    await loadFolderTree(folder);
  }, [loadFolderTree]);

  const applyLaunchTarget = useCallback(
    async (target: LaunchTarget) => {
      if (target.kind === "none" || !target.path) {
        return;
      }
      if (!target.exists) {
        setLaunchNotice(target.error ?? `Path not found: ${target.path}`);
        setScreen("welcome");
        setTabs([]);
        setActiveTabId(null);
        return;
      }
      setLaunchNotice(null);
      setEditorMode(settings.defaultView);
      if (target.kind === "folder") {
        await loadFolderTree(target.path);
        return;
      }
      try {
        const opened = await readMarkdownFile(target.path);
        const tab: OpenDocumentTab = {
          id: opened.path,
          name: opened.name,
          path: opened.path,
          displayPath: opened.path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || opened.path,
          content: opened.content,
          savedContent: opened.content,
          updatedAgo: "just now",
          readOnly: opened.readOnly,
        };
        setTabs((prev) => {
          const existing = prev.find((item) => item.path === tab.path);
          if (existing) return prev;
          return [...prev.filter((item) => !item.path.startsWith("sample://")), tab];
        });
        setActiveTabId(tab.id);
        setScreen("editor");
        trackRecent(opened.path, opened.name);
        void ensureWorkspaceForFile(opened.path);
        if (target.quick_look || target.kind === "quick_look") {
          setQuickLookFile(tab);
        }
      } catch (err) {
        setLaunchNotice(err instanceof Error ? err.message : String(err));
        setScreen("welcome");
      }
    },
    [loadFolderTree, settings.defaultView, trackRecent, ensureWorkspaceForFile]
  );

  useEffect(() => {
    if (!settingsReady || launchHandled) return;
    let cancelled = false;
    void getLaunchTarget().then(async (target) => {
      if (cancelled) return;
      setLaunchHandled(true);
      if (target.kind !== "none") {
        await applyLaunchTarget(target);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [applyLaunchTarget, launchHandled, settingsReady]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForLaunchTargets((target) => {
      void applyLaunchTarget(target);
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
  }, [applyLaunchTarget]);

  const openRecentFile = useCallback(
    async (entry: RecentFileEntry) => {
      try {
        await openPathFromDisk(entry.path);
      } catch {
        setRecentFiles((prev) => {
          const next = prev.filter((item) => item.path !== entry.path);
          persistSettings(settings, setupCompleted, next);
          return next;
        });
      }
    },
    [openPathFromDisk, persistSettings, settings, setupCompleted]
  );

  const createUntitledFile = useCallback(() => {
    const content = `# Untitled\n\nStart writing Markdown here.\n`;
    openDroppedFile("untitled.md", content);
  }, [openDroppedFile]);

  // Editor widgets register their callbacks once, so this must stay stable and
  // always resolve the current tab instead of capturing an old activeTabId.
  const updateActiveContent = useCallback((content: string) => {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    setTabs((prev) =>
      prev.map((tab) => (tab.id === tabId ? { ...tab, content } : tab))
    );
  }, []);

  const pathsMatch = useCallback((a: string, b: string) => {
    return a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();
  }, []);

  const handleWatcherEvent = useCallback(
    async (event: FileWatcherEvent) => {
      const tab = tabsRef.current.find((item) => pathsMatch(item.path, event.path));
      if (!tab) return;

      if (event.kind === "Removed") {
        setConflictForTab(tab.id, {
          tabId: tab.id,
          path: tab.path,
          name: tab.name,
          kind: "Removed",
        });
        return;
      }

      if (!isDirtyTab(tab)) {
        const captured = tab.content;
        try {
          const opened = await readMarkdownFile(tab.path);
          // The read is async: the user may have typed, saved, or closed the tab
          // while it was in flight. Keep their newer state and raise a conflict.
          const postRead = applyWatcherReload(
            tabsRef.current,
            tab.id,
            captured,
            opened,
            { path: tab.path, name: tab.name }
          );
          if (postRead.conflict) {
            setConflictForTab(tab.id, postRead.conflict);
            return;
          }
          setTabs((prev) =>
            applyWatcherReload(prev, tab.id, captured, opened, {
              path: tab.path,
              name: tab.name,
            }).tabs
          );
          setConflictForTab(tab.id, null);
        } catch {
          setConflictForTab(tab.id, {
            tabId: tab.id,
            path: tab.path,
            name: tab.name,
            kind: "Removed",
          });
        }
        return;
      }

      setConflictForTab(tab.id, {
        tabId: tab.id,
        path: tab.path,
        name: tab.name,
        kind: "Modified",
      });
    },
    [pathsMatch, setConflictForTab]
  );

  const resolveFileConflict = useCallback(
    async (choice: "reload" | "keep") => {
      if (!fileConflict) return;
      const tab = tabs.find((item) => item.id === fileConflict.tabId);
      if (!tab) {
        setConflictForTab(fileConflict.tabId, null);
        return;
      }

      if (choice === "keep") {
        setConflictForTab(tab.id, null);
        return;
      }

      if (fileConflict.kind === "Removed") {
        setConflictForTab(tab.id, null);
        // The conflict banner already asks the user to acknowledge that the
        // file was removed; don't ask about discarding edits a second time.
        await closeTab(tab.id, { force: true });
        return;
      }

      const captured = tab.content;
      try {
        const opened = await readMarkdownFile(tab.path);
        // A reload discards local edits, but anything typed while the read was
        // in flight must still be preserved. The dirty state is expected here
        // because the conflict banner was raised for this very reason.
        const postRead = applyWatcherReload(
          tabsRef.current,
          tab.id,
          captured,
          opened,
          { path: tab.path, name: tab.name, allowDirty: true }
        );
        if (postRead.conflict) {
          setConflictForTab(tab.id, postRead.conflict);
          return;
        }
        setTabs((prev) =>
          applyWatcherReload(prev, tab.id, captured, opened, {
            path: tab.path,
            name: tab.name,
            allowDirty: true,
          }).tabs
        );
      } catch {
        // Keep local edits if reload fails.
      }
      setConflictForTab(tab.id, null);
    },
    [closeTab, fileConflict, tabs, setConflictForTab]
  );

  const watchedPathsKey = tabs
    .map((tab) => tab.path)
    .filter((path) => !path.startsWith("sample://") && !path.startsWith("untitled://"))
    .join("\n");

  useEffect(() => {
    void watchOpenFiles(watchedPathsKey ? watchedPathsKey.split("\n") : []);
  }, [watchedPathsKey]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForFileWatcherEvents((event) => {
      void handleWatcherEvent(event);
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
  }, [handleWatcherEvent]);

  useEffect(() => {
    if (!settings.autosave || !activeTab) return;
    if (activeTab.path.startsWith("sample://") || activeTab.path.startsWith("untitled://")) {
      return;
    }
    if (activeTab.readOnly) return;
    if (!isDirtyTab(activeTab)) return;

    const tabId = activeTab.id;
    const path = activeTab.path;
    const handle = window.setTimeout(() => {
      void (async () => {
        const latest = tabsRef.current.find((tab) => tab.id === tabId);
        if (!latest || latest.readOnly || !isDirtyTab(latest)) return;
        const contentToSave = latest.content;
        try {
          await saveMarkdownFile(path, contentToSave);
          setTabs((prev) =>
            prev.map((tab) =>
              tab.id === tabId && tab.content === contentToSave
                ? { ...tab, savedContent: contentToSave, updatedAgo: "just now" }
                : tab
            )
          );
          setConflictForTab(tabId, null);
          setSaveError((prev) => (prev?.tabId === tabId ? null : prev));
        } catch (error) {
          // Leave the tab dirty and surface the failure instead of swallowing it.
          const detail = error instanceof Error ? error.message : String(error);
          setSaveError({ tabId, message: detail });
        }
      })();
    }, 800);

    return () => window.clearTimeout(handle);
  }, [
    activeTab?.id,
    activeTab?.path,
    activeTab?.content,
    activeTab?.savedContent,
    activeTab?.readOnly,
    settings.autosave,
  ]);

  useEffect(() => {
    if (!settings.autosave) return;
    const flushDirty = () => {
      for (const tab of tabsRef.current) {
        if (
          tab.readOnly ||
          tab.path.startsWith("sample://") ||
          tab.path.startsWith("untitled://") ||
          !isDirtyTab(tab)
        ) {
          continue;
        }
        void (async () => {
          const contentToSave = tab.content;
          try {
            await saveMarkdownFile(tab.path, contentToSave);
            setTabs((prev) =>
              prev.map((item) =>
                item.id === tab.id && item.content === contentToSave
                  ? { ...item, savedContent: contentToSave, updatedAgo: "just now" }
                  : item
              )
            );
            setConflictForTab(tab.id, null);
            setSaveError((prev) => (prev?.tabId === tab.id ? null : prev));
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            setSaveError({ tabId: tab.id, message: detail });
          }
        })();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushDirty();
    };
    window.addEventListener("blur", flushDirty);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", flushDirty);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [settings.autosave]);

  const saveTabAs = useCallback(
    async (tabId: string): Promise<boolean> => {
      const tab = tabs.find((item) => item.id === tabId);
      if (!tab) return false;
      const chosen = await saveFileDialog(tab.name);
      if (!chosen) return false;
      const created = await createMarkdownFile(chosen, tab.content);
      setTabs((prev) =>
        prev.map((item) =>
          item.id === tabId
            ? {
                ...item,
                id: created.path,
                name: created.name,
                path: created.path,
                displayPath:
                  created.path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || created.path,
                savedContent: tab.content,
                updatedAgo: "just now",
                readOnly: false,
              }
            : item
        )
      );
      setActiveTabId((prev) => (prev === tabId ? created.path : prev));
      setSaveError((prev) => (prev?.tabId === tabId ? null : prev));
      trackRecent(created.path, created.name);
      return true;
    },
    [tabs, trackRecent]
  );

  const saveActiveFileAs = useCallback(async () => {
    if (!activeTab) return;
    await saveTabAs(activeTab.id);
  }, [activeTab, saveTabAs]);

  const persistTab = useCallback(
    async (tab: OpenDocumentTab): Promise<boolean> => {
      if (tab.path.startsWith("sample://") || tab.path.startsWith("untitled://")) {
        return saveTabAs(tab.id);
      }
      await saveMarkdownFile(tab.path, tab.content);
      setTabs((prev) =>
        prev.map((item) =>
          item.id === tab.id
            ? { ...item, savedContent: tab.content, updatedAgo: "just now" }
            : item
        )
      );
      setSaveError((prev) => (prev?.tabId === tab.id ? null : prev));
      return true;
    },
    [saveTabAs]
  );

  const saveAllDirtyTabs = useCallback(async () => {
    let saved = true;
    for (const tab of tabs) {
      if (!isDirtyTab(tab)) continue;
      try {
        if (!(await persistTab(tab))) saved = false;
      } catch {
        saved = false;
      }
    }
    return saved;
  }, [persistTab, tabs]);

  const saveActiveFile = useCallback(async () => {
    // Read through a ref: keyboard handlers can outlive the render that created
    // them, and must still save the tab the user is looking at.
    const tab = activeTabRef.current;
    if (!tab) return;
    if (tab.path.startsWith("sample://") || tab.path.startsWith("untitled://")) {
      await saveTabAs(tab.id);
      return;
    }
    try {
      await saveMarkdownFile(tab.path, tab.content);
      setTabs((prev) =>
        prev.map((item) =>
          item.id === tab.id && item.content === tab.content
            ? { ...item, savedContent: tab.content, updatedAgo: "just now" }
            : item
        )
      );
      setSaveError((prev) => (prev?.tabId === tab.id ? null : prev));
      trackRecent(tab.path, tab.name);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setSaveError({ tabId: tab.id, message: detail });
      if (await askSaveAsAfterFailure(tab.name, detail)) {
        await saveTabAs(tab.id);
      }
    }
  }, [saveTabAs, trackRecent]);

  const openQuickLook = useCallback(
    (file?: WorkspaceFileNode) => {
      const openInApp = (tab: OpenDocumentTab) => setQuickLookFile(tab);

      // A failed native window handoff must not leave an empty preview. Read
      // the file from disk instead, or surface the failure in the modal.
      const openFromDisk = (tab: OpenDocumentTab) => {
        void readMarkdownFile(tab.path)
          .then((opened) => {
            setQuickLookError(null);
            openInApp({
              ...tab,
              name: opened.name || tab.name,
              content: opened.content,
              savedContent: opened.content,
              readOnly: opened.readOnly,
            });
          })
          .catch((error: unknown) => {
            const detail = error instanceof Error ? error.message : String(error);
            setQuickLookError(`Could not read ${tab.path}: ${detail}`);
            openInApp(tab);
          });
      };

      if (file && !file.isDir) {
        const tab: OpenDocumentTab = {
          id: file.id,
          name: file.name,
          path: file.path,
          displayPath: file.displayPath,
          content: file.content ?? "",
          savedContent: file.content ?? "",
          updatedAgo: file.updatedAgo ?? "2 h ago",
          readOnly: false,
        };
        if (!file.path.startsWith("sample://") && !file.path.startsWith("untitled://")) {
          void showQuickLookWindow(file.path, file.content).catch(() => openFromDisk(tab));
          return;
        }
        setQuickLookError(null);
        openInApp(tab);
        return;
      }
      if (activeTab) {
        if (
          !activeTab.path.startsWith("sample://") &&
          !activeTab.path.startsWith("untitled://")
        ) {
          void showQuickLookWindow(activeTab.path, activeTab.content).catch(() =>
            openFromDisk(activeTab)
          );
          return;
        }
        setQuickLookError(null);
        openInApp(activeTab);
      }
    },
    [activeTab]
  );

  const closeQuickLook = useCallback(() => {
    setQuickLookFile(null);
    setQuickLookError(null);
  }, []);

  const openSettingsAt = useCallback((section: SettingsSection) => {
    setSettingsSection(section);
    if (section === "about") {
      setScreen("about");
    } else {
      setScreen("settings");
    }
  }, []);

  const clearLaunchNotice = useCallback(() => setLaunchNotice(null), []);
  const dismissSaveError = useCallback(() => setSaveError(null), []);

  const value: AppStateContextValue = {
    screen,
    setScreen,
    editorMode,
    setEditorMode,
    settingsSection,
    setSettingsSection,
    settings,
    updateSettings,
    toggleSidebar,
    setupCompleted,
    completeSetup,
    settingsReady,
    files,
    expandedDirs,
    toggleDir,
    tabs,
    activeTabId,
    activeTab,
    selectTab,
    closeTab,
    openWorkspaceFile,
    openLocalFilePicker,
    openFolderPicker,
    openDroppedFile,
    openPathFromDisk,
    createUntitledFile,
    updateActiveContent,
    saveActiveFile,
    saveActiveFileAs,
    saveAllDirtyTabs,
    recentFiles,
    openRecentFile,
    renderedHtml,
    headings,
    wordCount,
    cursor,
    setCursor,
    activeHeadingId,
    setActiveHeadingId,
    readingProgress,
    setReadingProgress,
    previewTruncated,
    previewRenderedLines,
    previewTotalLines,
    previewLoading,
    showMorePreview,
    quickLookFile,
    quickLookError,
    openQuickLook,
    closeQuickLook,
    openSettingsAt,
    launchNotice,
    clearLaunchNotice,
    applyLaunchTarget,
    fileConflict,
    resolveFileConflict,
    saveError,
    dismissSaveError,
    saveTabAs,
  };

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error("useAppState must be used within AppStateProvider");
  }
  return ctx;
}

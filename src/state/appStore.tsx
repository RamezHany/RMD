import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  SAMPLE_WORKSPACE_FILES,
  WorkspaceFileNode,
  flattenWorkspaceFiles,
} from "../data/sampleWorkspace";
import {
  HeadingItem,
  LaunchTarget,
  RecentFileEntry,
  confirmDiscardChanges,
  createMarkdownFile,
  getLaunchTarget,
  listWorkspaceFiles,
  listenForLaunchTargets,
  loadRecentFiles,
  openFileDialog,
  openFolderDialog,
  readMarkdownFile,
  rememberRecentFile,
  renderMarkdown,
  saveFileDialog,
  saveMarkdownFile,
} from "../lib/bridge";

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
}

export interface RmdSettings {
  userName: string;
  workspaceFolder: string;
  defaultView: EditorMode;
  quickLookShortcut: string;
  setDefaultAppForMd: boolean;
  runInBackground: boolean;
  launchAtLogin: boolean;
  previewTheme: "light" | "dark";
  editorFontSize: number;
  tabSize: number;
  wordWrap: boolean;
  lineNumbers: boolean;
  autosave: boolean;
}

export interface CursorPosition {
  line: number;
  col: number;
  lineCount: number;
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
  files: WorkspaceFileNode[];
  expandedDirs: Record<string, boolean>;
  toggleDir: (dirId: string) => void;
  tabs: OpenDocumentTab[];
  activeTabId: string | null;
  activeTab: OpenDocumentTab | null;
  selectTab: (tabId: string) => void;
  closeTab: (tabId: string) => Promise<void>;
  openWorkspaceFile: (file: WorkspaceFileNode) => void;
  openLocalFilePicker: () => Promise<void>;
  openFolderPicker: () => Promise<void>;
  openDroppedFile: (name: string, content: string, path?: string) => void;
  openPathFromDisk: (path: string) => Promise<void>;
  createUntitledFile: () => void;
  updateActiveContent: (content: string) => void;
  saveActiveFile: () => Promise<void>;
  saveActiveFileAs: () => Promise<void>;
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
  quickLookFile: OpenDocumentTab | null;
  openQuickLook: (file?: WorkspaceFileNode) => void;
  closeQuickLook: () => void;
  openSettingsAt: (section: SettingsSection) => void;
  launchNotice: string | null;
  clearLaunchNotice: () => void;
  applyLaunchTarget: (target: LaunchTarget) => Promise<void>;
}

const DEFAULT_SETTINGS: RmdSettings = {
  userName: "Ramez Hany",
  workspaceFolder: "C:\\Users\\Ramez\\projects",
  defaultView: "read",
  quickLookShortcut: "Space",
  setDefaultAppForMd: true,
  runInBackground: true,
  launchAtLogin: false,
  previewTheme: "light",
  editorFontSize: 13,
  tabSize: 2,
  wordWrap: true,
  lineNumbers: true,
  autosave: true,
};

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
  const flatInitial = useMemo(() => flattenWorkspaceFiles(SAMPLE_WORKSPACE_FILES), []);
  const readmeFile = flatInitial[0];
  const guideFile = flatInitial.find((f) => f.id === "guide") ?? flatInitial[1];

  const [screen, setScreen] = useState<AppScreen>(initialRoute.screen);
  const [editorMode, setEditorMode] = useState<EditorMode>(initialRoute.mode);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [settings, setSettings] = useState<RmdSettings>(DEFAULT_SETTINGS);
  const [files, setFiles] = useState<WorkspaceFileNode[]>(SAMPLE_WORKSPACE_FILES);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({ "docs-dir": true });
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(() => loadRecentFiles());
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  const [launchHandled, setLaunchHandled] = useState(false);

  const [tabs, setTabs] = useState<OpenDocumentTab[]>(() => [
    {
      id: readmeFile.id,
      name: readmeFile.name,
      path: readmeFile.path,
      displayPath: readmeFile.displayPath,
      content: readmeFile.content ?? "",
      savedContent: readmeFile.content ?? "",
      updatedAgo: readmeFile.updatedAgo ?? "just now",
    },
    {
      id: guideFile.id,
      name: guideFile.name,
      path: guideFile.path,
      displayPath: guideFile.displayPath,
      content: guideFile.content ?? "",
      savedContent: guideFile.content ?? "",
      updatedAgo: guideFile.updatedAgo ?? "1d",
    },
  ]);
  const [activeTabId, setActiveTabId] = useState<string | null>(readmeFile.id);
  const [renderedHtml, setRenderedHtml] = useState<string>("");
  const [headings, setHeadings] = useState<HeadingItem[]>([]);
  const [wordCount, setWordCount] = useState<number>(0);
  const [cursor, setCursor] = useState<CursorPosition>({ line: 10, col: 24, lineCount: 24 });
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [readingProgress, setReadingProgress] = useState<number>(38);
  const [quickLookFile, setQuickLookFile] = useState<OpenDocumentTab | null>(() =>
    initialRoute.quickLook
      ? {
          id: readmeFile.id,
          name: readmeFile.name,
          path: readmeFile.path,
          displayPath: readmeFile.displayPath,
          content: readmeFile.content ?? "",
          savedContent: readmeFile.content ?? "",
          updatedAgo: "2 h ago",
        }
      : null
  );

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId]
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-preview-theme", settings.previewTheme);
  }, [settings.previewTheme]);

  useEffect(() => {
    let cancelled = false;
    const content = activeTab?.content ?? "";
    renderMarkdown(content, activeTab?.path).then((result) => {
      if (cancelled) return;
      setRenderedHtml(result.html);
      setHeadings(result.headings);
      setWordCount(result.word_count);
      if (result.headings.length > 0 && !activeHeadingId) {
        setActiveHeadingId(result.headings[0].id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab?.content]);

  const updateSettings = useCallback((patch: Partial<RmdSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleDir = useCallback((dirId: string) => {
    setExpandedDirs((prev) => ({ ...prev, [dirId]: !prev[dirId] }));
  }, []);

  const selectTab = useCallback((tabId: string) => {
    setActiveTabId(tabId);
    setScreen("editor");
  }, []);

  const closeTab = useCallback(
    async (tabId: string) => {
      const target = tabs.find((tab) => tab.id === tabId);
      if (target && isDirtyTab(target)) {
        const discard = await confirmDiscardChanges(target.name);
        if (!discard) return;
      }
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
    [activeTabId, tabs]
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
        });
        if (!file.path.startsWith("sample://")) {
          setRecentFiles(rememberRecentFile(file.path, file.name));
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
        });
        setRecentFiles(rememberRecentFile(opened.path, opened.name));
      });
    },
    [upsertTab]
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
      });
      if (path && !path.startsWith("untitled://")) {
        setRecentFiles(rememberRecentFile(path, name));
      }
    },
    [upsertTab]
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
      });
      setRecentFiles(rememberRecentFile(opened.path, opened.name));
    },
    [upsertTab]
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
    });
    setRecentFiles(rememberRecentFile(opened.path, opened.name));
  }, [upsertTab]);

  const loadFolderTree = useCallback(
    async (folder: string) => {
      const entries = (await listWorkspaceFiles(folder)) as RustWorkspaceEntry[];
      const mapped = mapWorkspaceEntries(entries, folder.replace(/\\/g, "/"));
      setFiles(mapped);
      setExpandedDirs({});
      updateSettings({ workspaceFolder: folder });
      setScreen("editor");
    },
    [updateSettings]
  );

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
        };
        setTabs((prev) => {
          const existing = prev.find((item) => item.path === tab.path);
          if (existing) return prev;
          return [...prev.filter((item) => !item.path.startsWith("sample://")), tab];
        });
        setActiveTabId(tab.id);
        setScreen("editor");
        setRecentFiles(rememberRecentFile(opened.path, opened.name));
        if (target.quick_look || target.kind === "quick_look") {
          setQuickLookFile(tab);
        }
      } catch (err) {
        setLaunchNotice(err instanceof Error ? err.message : String(err));
        setScreen("welcome");
      }
    },
    [loadFolderTree, settings.defaultView]
  );

  useEffect(() => {
    if (launchHandled) return;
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
  }, [applyLaunchTarget, launchHandled]);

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
          window.localStorage.setItem("rmd.recentFiles", JSON.stringify(next));
          return next;
        });
      }
    },
    [openPathFromDisk]
  );

  const createUntitledFile = useCallback(() => {
    const content = `# Untitled\n\nStart writing Markdown here.\n`;
    openDroppedFile("untitled.md", content);
  }, [openDroppedFile]);

  const updateActiveContent = useCallback(
    (content: string) => {
      if (!activeTabId) return;
      setTabs((prev) =>
        prev.map((tab) => (tab.id === activeTabId ? { ...tab, content } : tab))
      );
    },
    [activeTabId]
  );

  const saveActiveFileAs = useCallback(async () => {
    if (!activeTab) return;
    const chosen = await saveFileDialog(activeTab.name);
    if (!chosen) return;
    const created = await createMarkdownFile(chosen, activeTab.content);
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTab.id
          ? {
              ...tab,
              id: created.path,
              name: created.name,
              path: created.path,
              displayPath: created.path.replace(/\\/g, "/").replace(/\/[^/]+$/, "") || created.path,
              savedContent: activeTab.content,
              updatedAgo: "just now",
            }
          : tab
      )
    );
    setActiveTabId(created.path);
    setRecentFiles(rememberRecentFile(created.path, created.name));
  }, [activeTab]);

  const saveActiveFile = useCallback(async () => {
    if (!activeTab) return;
    if (activeTab.path.startsWith("sample://") || activeTab.path.startsWith("untitled://")) {
      await saveActiveFileAs();
      return;
    }
    await saveMarkdownFile(activeTab.path, activeTab.content);
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTab.id
          ? { ...tab, savedContent: tab.content, updatedAgo: "just now" }
          : tab
      )
    );
    setRecentFiles(rememberRecentFile(activeTab.path, activeTab.name));
  }, [activeTab, saveActiveFileAs]);

  const openQuickLook = useCallback(
    (file?: WorkspaceFileNode) => {
      if (file && !file.isDir) {
        setQuickLookFile({
          id: file.id,
          name: file.name,
          path: file.path,
          displayPath: file.displayPath,
          content: file.content ?? "",
          savedContent: file.content ?? "",
          updatedAgo: file.updatedAgo ?? "2 h ago",
        });
        return;
      }
      if (activeTab) {
        setQuickLookFile(activeTab);
      }
    },
    [activeTab]
  );

  const closeQuickLook = useCallback(() => {
    setQuickLookFile(null);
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

  const value: AppStateContextValue = {
    screen,
    setScreen,
    editorMode,
    setEditorMode,
    settingsSection,
    setSettingsSection,
    settings,
    updateSettings,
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
    quickLookFile,
    openQuickLook,
    closeQuickLook,
    openSettingsAt,
    launchNotice,
    clearLaunchNotice,
    applyLaunchTarget,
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

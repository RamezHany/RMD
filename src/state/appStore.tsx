import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  SAMPLE_WORKSPACE_FILES,
  WorkspaceFileNode,
  flattenWorkspaceFiles,
} from "../data/sampleWorkspace";
import {
  HeadingItem,
  openFileFromInput,
  renderMarkdown,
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
  closeTab: (tabId: string) => void;
  openWorkspaceFile: (file: WorkspaceFileNode) => void;
  openLocalFilePicker: () => Promise<void>;
  openDroppedFile: (name: string, content: string) => void;
  createUntitledFile: () => void;
  updateActiveContent: (content: string) => void;
  saveActiveFile: () => Promise<void>;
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
    renderMarkdown(content).then((result) => {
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
    (tabId: string) => {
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
    [activeTabId]
  );

  const openWorkspaceFile = useCallback((file: WorkspaceFileNode) => {
    if (file.isDir) return;
    setTabs((prev) => {
      const existing = prev.find((t) => t.id === file.id);
      if (existing) return prev;
      return [
        ...prev,
        {
          id: file.id,
          name: file.name,
          path: file.path,
          displayPath: file.displayPath,
          content: file.content ?? "",
          savedContent: file.content ?? "",
          updatedAgo: file.updatedAgo ?? "just now",
        },
      ];
    });
    setActiveTabId(file.id);
    setScreen("editor");
  }, []);

  const openDroppedFile = useCallback((name: string, content: string) => {
    const id = `local-${Date.now()}-${name}`;
    const newNode: WorkspaceFileNode = {
      id,
      name,
      path: name,
      displayPath: "local",
      content,
      updatedAgo: "just now",
    };
    setFiles((prev) => [newNode, ...prev]);
    setTabs((prev) => [
      ...prev,
      {
        id,
        name,
        path: name,
        displayPath: "local",
        content,
        savedContent: content,
        updatedAgo: "just now",
      },
    ]);
    setActiveTabId(id);
    setScreen("editor");
  }, []);

  const openLocalFilePicker = useCallback(async () => {
    const opened = await openFileFromInput();
    if (opened) {
      openDroppedFile(opened.name, opened.content);
    }
  }, [openDroppedFile]);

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

  const saveActiveFile = useCallback(async () => {
    if (!activeTab) return;
    await saveMarkdownFile(activeTab.path, activeTab.content);
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTab.id
          ? { ...tab, savedContent: tab.content, updatedAgo: "just now" }
          : tab
      )
    );
  }, [activeTab]);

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
    openDroppedFile,
    createUntitledFile,
    updateActiveContent,
    saveActiveFile,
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

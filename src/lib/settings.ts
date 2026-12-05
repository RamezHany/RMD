import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_SHORTCUTS } from "./shortcuts";
import {
  loadRecentFiles,
  MAX_RECENT_FILES,
  RECENT_FILES_KEY,
  type RecentFileEntry,
} from "./files";
import { isTauriRuntime } from "./runtime";

const SETTINGS_KEY = "rmd.settings";

export interface PersistedAppSettings {
  userName: string;
  workspaceFolder: string;
  defaultView: "code" | "write" | "split" | "read";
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
  shortcuts: Record<string, string>;
  setupCompleted: boolean;
  recentFiles: RecentFileEntry[];
}

export const DEFAULT_PERSISTED_SETTINGS: PersistedAppSettings = {
  userName: "Ramez Hany",
  workspaceFolder: "",
  defaultView: "read",
  quickLookShortcut: "Ctrl+Space",
  setDefaultAppForMd: true,
  runInBackground: true,
  launchAtLogin: false,
  previewTheme: "light",
  sidebarOpen: true,
  editorFontSize: 13,
  tabSize: 2,
  wordWrap: true,
  lineNumbers: true,
  autosave: true,
  shortcuts: {},
  setupCompleted: false,
  recentFiles: [],
};

function normalizePersistedSettings(raw: Partial<PersistedAppSettings> | null | undefined): PersistedAppSettings {
  const merged: PersistedAppSettings = {
    ...DEFAULT_PERSISTED_SETTINGS,
    ...(raw ?? {}),
    shortcuts: { ...(raw?.shortcuts ?? {}) },
    recentFiles: Array.isArray(raw?.recentFiles) ? raw!.recentFiles.slice(0, MAX_RECENT_FILES) : [],
  };
  const views = ["code", "write", "split", "read"] as const;
  if (!views.includes(merged.defaultView)) merged.defaultView = "read";
  if (!["light", "dark", "system"].includes(merged.previewTheme)) {
    merged.previewTheme = "light";
  }
  if (typeof merged.sidebarOpen !== "boolean") merged.sidebarOpen = true;
  // Bindings recorded by older builds on a non-Latin layout contain layout-specific
  // characters. Reset those to defaults; new recordings use physical key codes.
  const hasNonAscii = (value: string) => /[\u0080-\uFFFF]/.test(value);
  if (hasNonAscii(merged.quickLookShortcut)) {
    merged.quickLookShortcut = DEFAULT_SHORTCUTS.quickLook;
  }
  // Migrate the old plain-Space default so typing Space never opens Quick Look.
  if (merged.quickLookShortcut.trim().toLowerCase() === "space") {
    merged.quickLookShortcut = DEFAULT_SHORTCUTS.quickLook;
  }
  for (const [action, chord] of Object.entries(merged.shortcuts)) {
    if (hasNonAscii(chord)) {
      merged.shortcuts[action] =
        DEFAULT_SHORTCUTS[action as keyof typeof DEFAULT_SHORTCUTS] ?? DEFAULT_SHORTCUTS.quickLook;
    }
  }
  if ((merged.shortcuts.quickLook ?? "").trim().toLowerCase() === "space") {
    merged.shortcuts.quickLook = DEFAULT_SHORTCUTS.quickLook;
  }
  return merged;
}

export async function loadAppSettings(): Promise<PersistedAppSettings> {
  if (isTauriRuntime()) {
    try {
      const loaded = await invoke<PersistedAppSettings>("load_settings");
      return normalizePersistedSettings(loaded);
    } catch {
      return { ...DEFAULT_PERSISTED_SETTINGS };
    }
  }
  if (typeof window === "undefined") {
    return { ...DEFAULT_PERSISTED_SETTINGS };
  }
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      const recent = loadRecentFiles();
      return { ...DEFAULT_PERSISTED_SETTINGS, recentFiles: recent };
    }
    return normalizePersistedSettings(JSON.parse(raw) as Partial<PersistedAppSettings>);
  } catch {
    return { ...DEFAULT_PERSISTED_SETTINGS };
  }
}

export async function saveAppSettings(settings: PersistedAppSettings): Promise<void> {
  const normalized = normalizePersistedSettings(settings);
  if (isTauriRuntime()) {
    await invoke("save_settings", { settings: normalized });
    return;
  }
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalized));
  window.localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(normalized.recentFiles));
}

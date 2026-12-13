import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "./runtime";

export interface OpenedFileResult {
  path: string;
  name: string;
  content: string;
  sizeBytes: number;
  readOnly: boolean;
}

const MD_FILTERS = [{ name: "Markdown", extensions: ["md", "markdown"] }];
const HTML_FILTERS = [{ name: "HTML", extensions: ["html", "htm"] }];
export const RECENT_FILES_KEY = "rmd.recentFiles";
export const MAX_RECENT_FILES = 8;

export interface RecentFileEntry {
  path: string;
  name: string;
  displayPath: string;
  openedAt: number;
}

interface RustFileDocument {
  path: string;
  name: string;
  content: string;
  size_bytes: number;
  read_only: boolean;
}

function toOpenedFile(doc: RustFileDocument): OpenedFileResult {
  return {
    path: doc.path,
    name: doc.name,
    content: doc.content,
    sizeBytes: doc.size_bytes,
    readOnly: doc.read_only,
  };
}

function fileNameFromPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

function displayDirFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(0, idx) : normalized;
}

export function loadRecentFiles(): RecentFileEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_FILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentFileEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function rememberRecentFile(path: string, name?: string): RecentFileEntry[] {
  if (typeof window === "undefined" || path.startsWith("sample://") || path.startsWith("untitled://")) {
    return loadRecentFiles();
  }
  const entry: RecentFileEntry = {
    path,
    name: name ?? fileNameFromPath(path),
    displayPath: displayDirFromPath(path),
    openedAt: Date.now(),
  };
  const next = [entry, ...loadRecentFiles().filter((item) => item.path !== path)].slice(
    0,
    MAX_RECENT_FILES
  );
  window.localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
  return next;
}

export async function readMarkdownFile(path: string): Promise<OpenedFileResult> {
  // Every path that enters from a picker, a launch target or a recent-files
  // entry becomes an allowed opened document before Rust reads it.
  await registerOpenedFile(path);
  const doc = await invoke<RustFileDocument>("read_file", { path });
  return toOpenedFile(doc);
}

/** Register a path picked through a native dialog before Rust reads or writes it. */
export async function registerOpenedFile(path: string): Promise<void> {
  if (!isTauriRuntime() || path.startsWith("sample://") || path.startsWith("untitled://")) return;
  await invoke("register_opened_file", { path });
}

export async function saveMarkdownFile(path: string, content: string): Promise<void> {
  if (path.startsWith("sample://") || path.startsWith("untitled://")) {
    throw new Error("This document has no disk path yet. Use Save As first.");
  }
  if (!isTauriRuntime()) {
    throw new Error("Saving requires the RMD desktop app.");
  }
  await registerOpenedFile(path);
  await invoke("write_file", { path, content });
}

export async function createMarkdownFile(path: string, content: string): Promise<OpenedFileResult> {
  if (isTauriRuntime()) {
    await registerOpenedFile(path);
    const doc = await invoke<RustFileDocument>("create_file", { path, content });
    return toOpenedFile(doc);
  }
  return {
    path,
    name: fileNameFromPath(path),
    content,
    sizeBytes: new TextEncoder().encode(content).length,
    readOnly: false,
  };
}

export async function openFileDialog(): Promise<OpenedFileResult | null> {
  if (isTauriRuntime()) {
    const selected = await open({
      multiple: false,
      directory: false,
      filters: MD_FILTERS,
      title: "Open Markdown File",
    });
    if (!selected || Array.isArray(selected)) return null;
    const opened = await readMarkdownFile(selected);
    rememberRecentFile(opened.path, opened.name);
    return opened;
  }
  return openFileFromInput();
}

export async function openFolderDialog(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    multiple: false,
    directory: true,
    recursive: true,
    title: "Open Folder",
  });
  if (!selected || Array.isArray(selected)) return null;
  return selected;
}

export async function saveFileDialog(
  defaultPath?: string,
  kind: "markdown" | "html" = "markdown"
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await save({
    filters: kind === "html" ? HTML_FILTERS : MD_FILTERS,
    defaultPath,
    title: kind === "html" ? "Export HTML" : "Save Markdown As",
  });
  return selected ?? null;
}

/** Register directories whose files may be loaded through `asset://` URLs. */
export async function registerAssetRoots(paths: string[]): Promise<void> {
  if (!isTauriRuntime()) return;
  const roots = paths.filter(
    (path) => path && !path.startsWith("sample://") && !path.startsWith("untitled://")
  );
  if (roots.length === 0) return;
  await invoke("register_asset_roots", { paths: roots });
}

/** Validate a local image path against the runtime asset allow-list. */
export async function resolveAssetUrl(
  src: string,
  baseDir?: string | null
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("resolve_asset_url", { src, baseDir: baseDir ?? null });
}

export async function listWorkspaceFiles(root: string): Promise<
  Array<{
    name: string;
    path: string;
    is_dir: boolean;
    children: Array<unknown>;
  }>
> {
  return invoke("list_workspace_files", { root });
}

export type FileWatcherEventKind = "Modified" | "Removed";

export interface FileWatcherEvent {
  kind: FileWatcherEventKind;
  path: string;
}

export async function watchOpenFiles(paths: string[]): Promise<void> {
  if (!isTauriRuntime()) return;
  const diskPaths = paths.filter(
    (path) => path && !path.startsWith("sample://") && !path.startsWith("untitled://")
  );
  await invoke("watch_open_files", { paths: diskPaths });
}

export async function listenForFileWatcherEvents(
  onEvent: (event: FileWatcherEvent) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => undefined;
  }
  return listen<FileWatcherEvent>("rmd://file-watcher-event", (event) => {
    onEvent(event.payload);
  });
}

export function openFileFromInput(): Promise<OpenedFileResult | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".md,.markdown,.txt,text/markdown,text/plain";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const content = await file.text();
      resolve({
        path: file.name,
        name: file.name,
        content,
        sizeBytes: file.size,
        readOnly: false,
      });
    };
    input.click();
  });
}

/** Best-effort: Windows jump-list registration must never block opening a file. */
export async function registerRecentDocument(path: string): Promise<void> {
  if (!isTauriRuntime() || path.startsWith("sample://") || path.startsWith("untitled://")) return;
  try {
    await invoke("register_recent_document", { path });
  } catch {
    // Recent-doc registration is optional; the in-app list still works.
  }
}

// #244: one extension filter for native and HTML5 file drops.
export const MARKDOWN_FILE_PATTERN = /\.(md|markdown)$/i;

export function isMarkdownFileName(name: string): boolean {
  return MARKDOWN_FILE_PATTERN.test(name);
}

export const NON_MARKDOWN_DROP_MESSAGE =
  "Only .md or .markdown files can be dropped into RMD.";

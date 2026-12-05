import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { withAutoDirection } from "./bidi";
import { DEFAULT_SHORTCUTS } from "./shortcuts";
import { ask, message, open, save } from "@tauri-apps/plugin-dialog";
import paperCss from "../styles/markdown-paper.css?raw";
import tokensCss from "../styles/tokens.css?raw";

export interface HeadingItem {
  level: number;
  text: string;
  id: string;
  line: number;
}

export interface RenderedMarkdown {
  html: string;
  headings: HeadingItem[];
  word_count: number;
  line_count: number;
  truncated: boolean;
  total_lines: number;
  rendered_lines: number;
}

export interface OpenedFileResult {
  path: string;
  name: string;
  content: string;
  sizeBytes: number;
  readOnly: boolean;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugifyHeading(text: string, seen: Map<string, number>): string {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/^-+|-+$/g, "") || "section";
  const count = (seen.get(base) ?? 0) + 1;
  seen.set(base, count);
  return count === 1 ? base : `${base}-${count - 1}`;
}

function sanitizeImageSrc(rawSrc: string): string {
  const trimmed = rawSrc.trim();
  if (trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../") || trimmed.startsWith("data:image/")) {
    return trimmed;
  }
  // Zero-network rule: block unbundled remote URLs in browser preview fallback unless local asset
  return "";
}

function formatInline(raw: string): string {
  let out = escapeHtml(raw);
  // Images: ![alt](src)
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, src: string) => {
    const safeSrc = sanitizeImageSrc(src);
    if (!safeSrc) {
      return `<span class="badge-fallback">[${alt}]</span>`;
    }
    return `<img src="${escapeHtml(safeSrc)}" alt="${alt}" />`;
  });
  // Links: [label](href)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
    const cleanHref = href.trim();
    const allowed = cleanHref.startsWith("#") || cleanHref.startsWith("https://") || cleanHref.startsWith("http://");
    return allowed
      ? `<a href="${escapeHtml(cleanHref)}" rel="noopener noreferrer">${label}</a>`
      : label;
  });
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return out;
}

/**
 * Deterministic offline Markdown renderer used when running outside the Tauri desktop shell
 * (e.g. Vite browser preview). Inside Tauri, rendering runs in Rust via pulldown-cmark + ammonia.
 */
export function renderMarkdownOfflineFallback(source: string): RenderedMarkdown {
  const lines = source.split(/\r?\n/);
  const headings: HeadingItem[] = [];
  const seenSlugs = new Map<string, number>();
  const htmlParts: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```(\w*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        codeLines.push(escapeHtml(lines[i]));
        i += 1;
      }
      i += 1;
      htmlParts.push(
        `<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ""}>${codeLines.join("\n")}</code></pre>`
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawText = headingMatch[2].trim();
      const id = slugifyHeading(rawText, seenSlugs);
      headings.push({ level, text: rawText, id, line: i + 1 });
      htmlParts.push(`<h${level} id="${escapeHtml(id)}">${formatInline(rawText)}</h${level}>`);
      i += 1;
      continue;
    }

    // Tables (header | separator | rows)
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(parseCells(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      htmlParts.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Blockquote
    if (line.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        quoteLines.push(formatInline(lines[i].replace(/^>\s?/, "")));
        i += 1;
      }
      htmlParts.push(`<blockquote><p>${quoteLines.join("<br/>")}</p></blockquote>`);
      continue;
    }

    // Unordered or task list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      let isTaskList = false;
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\s*[-*]\s+/, "");
        const taskMatch = body.match(/^\[(x|X|\s)\]\s+(.+)$/);
        if (taskMatch) {
          isTaskList = true;
          const checked = taskMatch[1].toLowerCase() === "x";
          const icon = checked
            ? `<span class="task-check">✓</span>`
            : `<span class="task-box"></span>`;
          items.push(`<li class="task-list-item">${icon}<span>${formatInline(taskMatch[2])}</span></li>`);
        } else {
          items.push(`<li>${formatInline(body)}</li>`);
        }
        i += 1;
      }
      htmlParts.push(`<ul${isTaskList ? ' class="contains-task-list"' : ""}>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${formatInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i += 1;
      }
      htmlParts.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    if (line.trim() === "---" || line.trim() === "***") {
      htmlParts.push("<hr />");
      i += 1;
      continue;
    }

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].match(/^(#{1,6}\s|```|>|\s*[-*]\s|\s*\d+\.\s|---$)/)
    ) {
      paraLines.push(formatInline(lines[i]));
      i += 1;
    }
    htmlParts.push(`<p>${paraLines.join(" ")}</p>`);
  }

  const wordCount = source.trim() ? source.trim().split(/\s+/).length : 0;
  return {
    html: htmlParts.join("\n"),
    headings,
    word_count: wordCount,
    line_count: lines.length,
    truncated: false,
    total_lines: lines.length,
    rendered_lines: lines.length,
  };
}

function documentBaseDir(path: string | undefined | null): string | null {
  if (!path || path.startsWith("sample://") || path.startsWith("untitled://")) {
    return null;
  }
  const unix = path.lastIndexOf("/");
  const win = path.lastIndexOf("\\");
  const idx = Math.max(unix, win);
  if (idx <= 0) return null;
  return path.slice(0, idx);
}

function rewriteLocalImageSources(html: string): string {
  return html.replace(/<img\b([^>]*?)\bsrc="([^"]+)"/gi, (full, attrs: string, src: string) => {
    const looksAbsolute =
      src.startsWith("/") ||
      /^[A-Za-z]:[\\/]/.test(src) ||
      src.startsWith("\\\\");
    if (!looksAbsolute || src.startsWith("asset:") || src.startsWith("http") || src.startsWith("data:")) {
      return full;
    }
    try {
      const converted = convertFileSrc(src);
      return `<img${attrs}src="${converted}"`;
    } catch {
      return full;
    }
  });
}

export async function renderMarkdown(
  source: string,
  documentPath?: string | null,
  maxLines?: number
): Promise<RenderedMarkdown> {
  if (isTauriRuntime()) {
    const rendered = await invoke<RenderedMarkdown>("render_markdown", {
      source,
      baseDir: documentBaseDir(documentPath),
      maxLines: maxLines ?? null,
    });
    return {
      ...rendered,
      html: withAutoDirection(rewriteLocalImageSources(rendered.html)),
    };
  }
  const fallback = renderMarkdownOfflineFallback(source);
  return { ...fallback, html: withAutoDirection(fallback.html) };
}

const MD_FILTERS = [{ name: "Markdown", extensions: ["md", "markdown"] }];
const HTML_FILTERS = [{ name: "HTML", extensions: ["html", "htm"] }];
const RECENT_FILES_KEY = "rmd.recentFiles";
const SETTINGS_KEY = "rmd.settings";
const MAX_RECENT_FILES = 8;

export interface RecentFileEntry {
  path: string;
  name: string;
  displayPath: string;
  openedAt: number;
}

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
  const hasNonAscii = (value: string) => /[^\x00-\x7F]/.test(value);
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
  const doc = await invoke<RustFileDocument>("read_file", { path });
  return toOpenedFile(doc);
}

export async function saveMarkdownFile(path: string, content: string): Promise<void> {
  if (path.startsWith("sample://") || path.startsWith("untitled://")) {
    throw new Error("This document has no disk path yet. Use Save As first.");
  }
  if (!isTauriRuntime()) {
    throw new Error("Saving requires the RMD desktop app.");
  }
  await invoke("write_file", { path, content });
}

export async function createMarkdownFile(path: string, content: string): Promise<OpenedFileResult> {
  if (isTauriRuntime()) {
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

const PRINT_ROOT_ID = "rmd-print-root";

/** Resolve the theme actually applied to the document (System may be either). */
export function effectivePreviewTheme(): "light" | "dark" {
  return document.documentElement.getAttribute("data-preview-theme") === "dark"
    ? "dark"
    : "light";
}

/** Self-contained HTML using the same theme tokens and paper styles as the app. */
export function buildStandaloneHtml(
  html: string,
  theme: "light" | "dark",
  title: string
): string {
  const safeTitle = escapeHtml(title || "RMD document");
  const styles = `${tokensCss}\n${paperCss}\nbody { margin: 0; background: var(--paper-bg); }\n.markdown-paper { width: auto; max-width: 980px; margin: 0 auto; box-shadow: none; border: none; }`;
  return `<!doctype html>
<html lang="en" data-preview-theme="${theme}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>${styles}</style>
</head>
<body>
<article class="markdown-paper markdown-paper--read">${html}</article>
</body>
</html>`;
}

function ensurePrintRoot(): HTMLElement {
  let root = document.getElementById(PRINT_ROOT_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = PRINT_ROOT_ID;
    document.body.appendChild(root);
  }
  return root;
}

/** Print the rendered document. The native dialog offers Save as PDF on Windows. */
export async function printDocument(html: string, theme: "light" | "dark"): Promise<void> {
  const root = ensurePrintRoot();
  root.innerHTML = `<article class="markdown-paper markdown-paper--read" data-preview-theme="${theme}">${html}</article>`;
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  if (isTauriRuntime()) {
    await invoke("print_document");
  } else {
    window.print();
  }
}

export async function exportHtml(
  html: string,
  theme: "light" | "dark",
  fileName: string
): Promise<void> {
  const suggested = fileName.replace(/\.(md|markdown)$/i, ".html") || "document.html";
  const chosen = await saveFileDialog(suggested, "html");
  if (!chosen) return;
  await saveMarkdownFile(chosen, buildStandaloneHtml(html, theme, fileName));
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

export async function getCurrentWindowLabel(): Promise<string> {
  if (!isTauriRuntime()) return "main";
  return getCurrentWindow().label;
}

export interface QuickLookDocument {
  path: string;
  name: string;
  content: string;
}

export async function showQuickLookWindow(
  path: string,
  content?: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("show_quick_look", { path, content: content ?? null });
}

export async function getQuickLookDocument(): Promise<QuickLookDocument | null> {
  if (!isTauriRuntime()) return null;
  return invoke<QuickLookDocument | null>("quick_look_document");
}

export async function closeQuickLookWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("close_quick_look");
}

export async function promoteQuickLookToEditor(path: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("promote_quick_look_to_editor", { path });
}

export async function listenForQuickLookOpen(
  onOpen: (document: QuickLookDocument) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  return listen<{ document: QuickLookDocument }>("rmd://quicklook-open", (event) => {
    onOpen(event.payload.document);
  });
}

export async function confirmDiscardChanges(fileName: string): Promise<boolean> {
  if (isTauriRuntime()) {
    return ask(`"${fileName}" has unsaved changes. Discard them?`, {
      title: "Unsaved changes",
      kind: "warning",
    });
  }
  return window.confirm(`"${fileName}" has unsaved changes. Discard them?`);
}

/** Offer Save As after a failed write instead of silently dropping the edit. */
export async function askSaveAsAfterFailure(fileName: string, detail: string): Promise<boolean> {
  const text = `Could not save "${fileName}".\n${detail}\n\nSave a copy with Save As?`;
  if (!isTauriRuntime()) return window.confirm(text);
  const answer = await message(text, {
    title: "Save failed",
    kind: "error",
    buttons: { ok: "Save As…", cancel: "Cancel" },
  });
  return answer === "Save As…";
}

export type CloseChoice = "Save" | "Don't save" | "Cancel";

/** Native three-way close prompt: Save, Don't save, Cancel. */
export async function askSaveBeforeClose(fileNames: string[]): Promise<CloseChoice> {
  const list = fileNames.map((name) => `"${name}"`).join(", ");
  const text = `${list} ${fileNames.length === 1 ? "has" : "have"} unsaved changes. Save before closing?`;
  if (!isTauriRuntime()) {
    return window.confirm(`${text} (OK = Save, Cancel = Don't save)`)
      ? "Save"
      : "Don't save";
  }
  const answer = await message(text, {
    title: "Unsaved changes",
    kind: "warning",
    buttons: { yes: "Save", no: "Don't save", cancel: "Cancel" },
  });
  if (answer === "Save") return "Save";
  if (answer === "Don't save") return "Don't save";
  return "Cancel";
}

export async function listenForWindowCloseRequest(
  onRequest: (event: { preventDefault: () => void }) => void | Promise<void>
): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  return getCurrentWindow().onCloseRequested(onRequest);
}

/** Finish a close request after the prompt. Hidden windows keep the tray app alive. */
export async function finishWindowClose(hideInsteadOfExit: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  const win = getCurrentWindow();
  if (hideInsteadOfExit) {
    await win.hide();
    return;
  }
  await win.destroy();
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

export async function listenForNativeFileDrops(
  onPaths: (paths: string[]) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => undefined;
  }
  const unlisten = await getCurrentWindow().onDragDropEvent((event) => {
    if (event.payload.type === "drop") {
      const paths = event.payload.paths.filter((path) =>
        /\.(md|markdown)$/i.test(path)
      );
      if (paths.length > 0) {
        onPaths(paths);
      }
    }
  });
  return unlisten;
}

export type LaunchKind = "none" | "file" | "folder" | "quick_look";

export interface LaunchTarget {
  kind: LaunchKind;
  path: string | null;
  exists: boolean;
  error: string | null;
  quick_look: boolean;
}

export async function getLaunchTarget(): Promise<LaunchTarget> {
  if (!isTauriRuntime()) {
    return { kind: "none", path: null, exists: false, error: null, quick_look: false };
  }
  return invoke<LaunchTarget>("get_launch_target");
}

export async function listenForLaunchTargets(
  onTarget: (target: LaunchTarget) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => undefined;
  }
  return listen<LaunchTarget>("rmd://open-launch-target", (event) => {
    onTarget(event.payload);
  });
}

export type RmdTheme = "light" | "dark";

/** `null` makes the native window follow the operating system theme. */
export async function setNativeTheme(theme: RmdTheme | null): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().setTheme(theme);
  } catch {
    // Older runtimes may not expose theme control; CSS still follows the OS.
  }
}

export async function listenForNativeThemeChange(
  onTheme: (theme: RmdTheme) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  try {
    return await getCurrentWindow().onThemeChanged((event) => onTheme(event.payload));
  } catch {
    return () => undefined;
  }
}

export type SnapZone =
  | "left"
  | "right"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "maximize";

/** Snap Layouts replacement for the frameless title bar (no native HTMAXBUTTON). */
export async function snapWindow(zone: SnapZone): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("snap_window", { zone });
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return getCurrentWindow().isMaximized();
}

export async function listenForWindowResize(onResize: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  return getCurrentWindow().onResized(() => onResize());
}

export async function performWindowAction(action: "minimize" | "maximize" | "close"): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  const win = getCurrentWindow();
  if (action === "minimize") {
    await win.minimize();
  } else if (action === "maximize") {
    await win.toggleMaximize();
  } else {
    await win.close();
  }
}

/** Confirm before handing an explicitly clicked link to the system browser. */
export async function confirmOpenExternalUrl(url: string): Promise<boolean> {
  const text = `Open this link in your browser?\n${url}`;
  if (!isTauriRuntime()) return window.confirm(text);
  return ask(text, {
    title: "Open external link",
    kind: "info",
    okLabel: "Open in browser",
    cancelLabel: "Cancel",
  });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function setLaunchAtLogin(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  const { enable, disable } = await import("@tauri-apps/plugin-autostart");
  if (enabled) {
    await enable();
  } else {
    await disable();
  }
  await invoke("set_launch_at_login", { enabled });
}

export async function setMarkdownFileAssociation(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_markdown_file_association", { enabled });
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

/** Local-only diagnostics: never sends anything over the network. */
export async function logWebviewError(message: string, source?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke("log_webview_error", { message, source: source ?? null });
  } catch {
    // Logging must never mask the original error.
  }
}

export async function getDiagnostics(): Promise<string> {
  if (!isTauriRuntime()) return "Diagnostics are only available in the desktop app.";
  try {
    return await invoke<string>("get_diagnostics");
  } catch (error) {
    return `Could not read diagnostics: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export function detectDesktopPlatform(): "macos" | "windows" | "linux" {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
  const platform = typeof navigator !== "undefined" ? navigator.platform.toLowerCase() : "";
  if (platform.includes("mac") || ua.includes("mac os")) return "macos";
  if (platform.includes("win") || ua.includes("windows")) return "windows";
  return "linux";
}

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { registerOpenedFile } from "./files";
import { isTauriRuntime } from "./runtime";
import { logWebviewError } from "./shell";

export async function getCurrentWindowLabel(): Promise<string> {
  if (!isTauriRuntime()) return "main";
  return getCurrentWindow().label;
}

export interface QuickLookDocument {
  path: string;
  name: string;
  content: string;
  /** True when Rust sent only a bounded prefix of the file. */
  truncated: boolean;
}

export async function showQuickLookWindow(
  path: string,
  content?: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await registerOpenedFile(path);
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
  await registerOpenedFile(path);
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

export interface QuickLookErrorPayload {
  message: string;
}

export async function listenForQuickLookError(
  onError: (message: string) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  return listen<QuickLookErrorPayload>("rmd://quicklook-error", (event) => {
    onError(event.payload.message);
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

/**
 * Surface a failed window IPC call without leaving the caller's promise rejected.
 * Logging is local-only; the native dialog makes the failure visible to the user.
 */
function reportWindowActionFailure(action: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  void logWebviewError(`Window ${action} failed: ${detail}`, "window");
  void message(`Could not ${action} the window.\n${detail}`, {
    title: "Window action failed",
    kind: "error",
  }).catch(() => undefined);
}

/** Finish a close request after the prompt. Hidden windows keep the tray app alive. */
export async function finishWindowClose(hideInsteadOfExit: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentWindow();
    if (hideInsteadOfExit) {
      await win.hide();
      return;
    }
    await win.destroy();
  } catch (error) {
    reportWindowActionFailure(hideInsteadOfExit ? "hide" : "close", error);
  }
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
  try {
    const win = getCurrentWindow();
    if (action === "minimize") {
      await win.minimize();
    } else if (action === "maximize") {
      await win.toggleMaximize();
    } else {
      await win.close();
    }
  } catch (error) {
    reportWindowActionFailure(action, error);
  }
}

export function detectDesktopPlatform(): "macos" | "windows" | "linux" {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
  const platform = typeof navigator !== "undefined" ? navigator.platform.toLowerCase() : "";
  if (platform.includes("mac") || ua.includes("mac os")) return "macos";
  if (platform.includes("win") || ua.includes("windows")) return "windows";
  return "linux";
}

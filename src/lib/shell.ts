import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "./runtime";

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

/** Confirm with the user before handing an explicitly clicked link to the browser. */
export async function confirmAndOpenExternalUrl(url: string): Promise<void> {
  if (await confirmOpenExternalUrl(url)) await openExternalUrl(url);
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

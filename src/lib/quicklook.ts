/**
 * Pure Quick Look helpers. Kept free of Tauri/React so the same rules can be
 * unit-tested and reused by both the in-app modal and the standalone window.
 */

export const QUICK_LOOK_MAX_LINES = 2000;
export const QUICK_LOOK_MAX_BYTES = 1024 * 1024;

export interface CappedQuickLookContent {
  content: string;
  truncated: boolean;
}

/**
 * Bound a document before handing it to the webview: no more than `maxLines`
 * lines and no more than `maxBytes` UTF-8 bytes (a single huge line is capped
 * too). The prefix always ends on a code-point boundary.
 */
export function capQuickLookContent(
  source: string,
  maxLines = QUICK_LOOK_MAX_LINES,
  maxBytes = QUICK_LOOK_MAX_BYTES
): CappedQuickLookContent {
  const encoder = new TextEncoder();
  let end = 0;
  let index = 0;
  let lines = 0;
  let bytes = 0;

  while (index < source.length) {
    if (lines >= maxLines) break;

    let lineEnd = source.indexOf("\n", index);
    lineEnd = lineEnd === -1 ? source.length : lineEnd + 1;
    const lineBytes = encoder.encode(source.slice(index, lineEnd)).length;

    if (bytes + lineBytes > maxBytes) {
      // Accept whole code points until the byte budget runs out.
      let cursor = index;
      let remaining = Math.max(0, maxBytes - bytes);
      while (cursor < lineEnd && remaining > 0) {
        const codePoint = source.codePointAt(cursor) ?? 0;
        const width = codePoint > 0xffff ? 2 : 1;
        const charBytes = encoder.encode(source.slice(cursor, cursor + width)).length;
        if (charBytes > remaining) break;
        cursor += width;
        remaining -= charBytes;
      }
      end = cursor;
      break;
    }

    bytes += lineBytes;
    end = lineEnd;
    lines += 1;
    index = lineEnd;
  }

  return { content: source.slice(0, end), truncated: end < source.length };
}

/** Directory portion of a path, preserving the platform's native separators. */
export function formatQuickLookDisplayPath(path: string): string {
  const split = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (split <= 0) return path;
  // Keep a Windows drive root (C:\file.md -> C:\).
  if (split === 2 && path[1] === ":" && (path[2] === "\\" || path[2] === "/")) {
    return path.slice(0, split + 1);
  }
  return path.slice(0, split);
}

const CONTROL_SELECTOR =
  "button, a[href], input, select, textarea, [role='button'], [contenteditable='true']";

/** True when a focusable control (not the dialog itself) owns the keyboard. */
export function isInteractiveControl(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as HTMLElement;
  if (element.isContentEditable) return true;
  if (typeof element.closest !== "function") return false;
  return element.closest(CONTROL_SELECTOR) !== null;
}

/**
 * Next element to focus when Tab is pressed inside a modal, or `null` when the
 * browser's default tab order can be left alone.
 */
export function trappedTabTarget(
  focusables: HTMLElement[],
  active: HTMLElement | null,
  shift: boolean
): HTMLElement | null {
  if (focusables.length === 0) return null;
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  if (!active || !focusables.includes(active)) return first;
  if (shift && active === first) return last;
  if (!shift && active === last) return first;
  return null;
}

export type QuickLookPlatform = "macos" | "windows" | "linux";

/** Truthful, platform-aware entry points (no Explorer global-shortcut claims). */
export function quickLookEntryHint(platform: QuickLookPlatform): string {
  if (platform === "linux") {
    return "Use it on a file in RMD's sidebar or editor, or run `rmd --quick-look file.md`.";
  }
  return "Use it on a file open in RMD, or run `rmd --quick-look file.md`.";
}

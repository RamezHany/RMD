export type ShortcutAction =
  | "openFile"
  | "openFolder"
  | "save"
  | "saveAs"
  | "newFile"
  | "closeTab"
  | "nextTab"
  | "prevTab"
  | "modeCode"
  | "modeWrite"
  | "modeSplit"
  | "modeRead"
  | "quickLook"
  | "toggleSidebar"
  | "settings"
  | "find";

export type ShortcutMap = Record<ShortcutAction, string>;

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  openFile: "Open file",
  openFolder: "Open folder",
  save: "Save file",
  saveAs: "Save as",
  newFile: "New file",
  closeTab: "Close tab",
  nextTab: "Next tab",
  prevTab: "Previous tab",
  modeCode: "Switch to Code",
  modeWrite: "Switch to Write",
  modeSplit: "Switch to Split",
  modeRead: "Switch to Read",
  quickLook: "Quick Look",
  toggleSidebar: "Toggle sidebar",
  settings: "Open Settings",
  find: "Find in file",
};

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  openFile: "Ctrl+O",
  openFolder: "Ctrl+Shift+O",
  save: "Ctrl+S",
  saveAs: "Ctrl+Shift+S",
  newFile: "Ctrl+N",
  closeTab: "Ctrl+W",
  nextTab: "Ctrl+Tab",
  prevTab: "Ctrl+Shift+Tab",
  modeCode: "Ctrl+1",
  modeWrite: "Ctrl+2",
  modeSplit: "Ctrl+3",
  modeRead: "Ctrl+4",
  quickLook: "Ctrl+Space",
  toggleSidebar: "Ctrl+B",
  settings: "Ctrl+,",
  find: "Ctrl+F",
};

export const SHORTCUT_ACTIONS = Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[];

function normalizeKeyToken(token: string): string {
  const t = token.trim().toLowerCase();
  if (t === "control") return "ctrl";
  if (t === "cmd" || t === "command" || t === "meta" || t === "super" || t === "win" || t === "windows") return "meta";
  if (t === "option") return "alt";
  if (t === "escape") return "esc";
  if (t === " ") return "space";
  if (t === "spacebar") return "space";
  return t;
}

/** Physical-key token for a `KeyboardEvent.code` (independent of keyboard layout). */
export function keyTokenFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code) || /^Numpad[0-9]$/.test(code)) return code.slice(-1);
  if (/^F\d+$/.test(code)) return code.toUpperCase();
  const named: Record<string, string> = {
    Space: "Space",
    Enter: "Enter",
    NumpadEnter: "Enter",
    Escape: "Esc",
    Tab: "Tab",
    Backspace: "Backspace",
    Delete: "Delete",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    IntlBackslash: "\\",
  };
  return named[code] ?? null;
}

/** #195: Ctrl and Meta are distinct modifiers, named per platform when recording. */
function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform ?? navigator.platform;
  return /mac|iphone|ipad|ipod/i.test(platform ?? "");
}

export function formatShortcutEvent(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.metaKey) parts.push(isMacPlatform() ? "Cmd" : "Win");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");

  // Prefer the physical key so an Arabic layout records KeyA as "A", not a fatha.
  const key = keyTokenFromCode(e.code) ?? e.key;

  const isModifierOnly = ["Control", "Meta", "Alt", "Shift"].includes(e.key);
  if (!isModifierOnly && key) {
    parts.push(key);
  }
  return parts.join("+");
}

export function eventMatchesShortcut(e: KeyboardEvent, chord: string): boolean {
  const wanted = chord.split("+").map(normalizeKeyToken).filter(Boolean);
  if (wanted.length === 0) return false;

  // #195: Ctrl and Meta must match separately. Win+S must not fire Ctrl+S.
  const needCtrl = wanted.includes("ctrl");
  const needMeta = wanted.includes("meta");
  const needShift = wanted.includes("shift");
  const needAlt = wanted.includes("alt");
  const keyToken = wanted.find((p) => !["ctrl", "meta", "shift", "alt"].includes(p));
  if (!keyToken) return false;

  if (needCtrl !== e.ctrlKey) return false;
  if (needMeta !== e.metaKey) return false;
  if (needShift !== e.shiftKey) return false;
  if (needAlt !== e.altKey) return false;

  const eventKey = normalizeKeyToken(e.key === " " ? "space" : e.key);
  const eventCode = normalizeKeyToken(e.code.replace(/^Key/, "").replace(/^Digit/, ""));
  const physicalKey = normalizeKeyToken(keyTokenFromCode(e.code) ?? e.code);
  return eventKey === keyToken || eventCode === keyToken || physicalKey === keyToken;
}

export function findShortcutConflicts(
  shortcuts: ShortcutMap,
  action: ShortcutAction,
  chord: string
): ShortcutAction[] {
  const normalized = chord.split("+").map(normalizeKeyToken).join("+");
  return SHORTCUT_ACTIONS.filter((other) => {
    if (other === action) return false;
    const otherNorm = shortcuts[other].split("+").map(normalizeKeyToken).join("+");
    return otherNorm === normalized;
  });
}

export function mergeShortcuts(raw?: Partial<ShortcutMap> | null): ShortcutMap {
  return { ...DEFAULT_SHORTCUTS, ...(raw ?? {}) };
}

// #187: a chord captured by a recorder must never run its app action. A shared
// flag lets the global capture-phase handler stand down while recording.
let recordingCount = 0;

export function isRecordingShortcut(): boolean {
  return recordingCount > 0;
}

export function startShortcutRecording(): () => void {
  recordingCount += 1;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    recordingCount = Math.max(0, recordingCount - 1);
  };
}

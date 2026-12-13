import { afterEach, describe, expect, it, vi } from "vitest";
import {
  eventMatchesShortcut,
  findShortcutConflicts,
  formatShortcutEvent,
  isRecordingShortcut,
  mergeShortcuts,
  startShortcutRecording,
} from "./shortcuts";

function keyEvent(init: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  } as KeyboardEvent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Ctrl vs Meta matching (#195)", () => {
  const ctrlS = keyEvent({ key: "s", code: "KeyS", ctrlKey: true });
  const winS = keyEvent({ key: "s", code: "KeyS", metaKey: true });

  it("does not fire a Ctrl binding for Win+S", () => {
    expect(eventMatchesShortcut(ctrlS, "Ctrl+S")).toBe(true);
    expect(eventMatchesShortcut(winS, "Ctrl+S")).toBe(false);
  });

  it("matches a Win/Cmd binding only with the meta modifier", () => {
    expect(eventMatchesShortcut(winS, "Win+S")).toBe(true);
    expect(eventMatchesShortcut(ctrlS, "Win+S")).toBe(false);
    expect(eventMatchesShortcut(winS, "Cmd+S")).toBe(true);
  });

  it("names the meta modifier for the platform when recording", () => {
    vi.stubGlobal("navigator", { platform: "Win32" });
    expect(formatShortcutEvent(winS)).toBe("Win+S");
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    expect(formatShortcutEvent(winS)).toBe("Cmd+S");
    expect(formatShortcutEvent(ctrlS)).toBe("Ctrl+S");
  });

  it("treats Cmd and Win spellings as the same chord for conflicts", () => {
    const shortcuts = mergeShortcuts({ save: "Win+S", saveAs: "Win+S" });
    expect(findShortcutConflicts(shortcuts, "save", "Cmd+S")).toEqual(["saveAs"]);
    expect(findShortcutConflicts(shortcuts, "saveAs", "Cmd+S")).toEqual(["save"]);
  });
});

describe("shortcut recording flag (#187)", () => {
  it("tracks nested recorders and resets on every stop", () => {
    const stopOuter = startShortcutRecording();
    expect(isRecordingShortcut()).toBe(true);
    const stopInner = startShortcutRecording();
    stopOuter();
    expect(isRecordingShortcut()).toBe(true);
    stopInner();
    expect(isRecordingShortcut()).toBe(false);
    stopInner();
    expect(isRecordingShortcut()).toBe(false);
  });
});

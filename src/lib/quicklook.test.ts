import { describe, expect, it } from "vitest";
import {
  QUICK_LOOK_MAX_BYTES,
  QUICK_LOOK_MAX_LINES,
  capQuickLookContent,
  formatQuickLookDisplayPath,
  isInteractiveControl,
  quickLookEntryHint,
  trappedTabTarget,
} from "./quicklook";

function fakeControl(tagName: string, isContentEditable = false): HTMLElement {
  const element: { tagName: string; isContentEditable: boolean; closest: (s: string) => unknown } = {
    tagName,
    isContentEditable,
    closest: (selector: string) => (selector.includes(tagName) ? element : null),
  };
  return element as unknown as HTMLElement;
}

describe("capQuickLookContent", () => {
  it("keeps small documents intact", () => {
    const source = "# Hello\n\nWorld\n";
    expect(capQuickLookContent(source)).toEqual({ content: source, truncated: false });
  });

  it("caps by line count", () => {
    const source = Array.from({ length: 10 }, (_, i) => `Line ${i}`).join("\n");
    const result = capQuickLookContent(source, 3, 1024);
    expect(result.content).toBe("Line 0\nLine 1\nLine 2\n");
    expect(result.truncated).toBe(true);
  });

  it("caps a single huge line by bytes without splitting a code point", () => {
    const source = "🙂".repeat(100);
    const result = capQuickLookContent(source, 2000, 10);
    expect(result.content).toBe("🙂".repeat(2));
    expect(result.truncated).toBe(true);
    expect(() => JSON.stringify(result.content)).not.toThrow();
  });

  it("uses the documented defaults for a file that is both long and large", () => {
    const line = "x".repeat(1024);
    const source = Array.from({ length: QUICK_LOOK_MAX_LINES + 5 }, () => line).join("\n");
    const result = capQuickLookContent(source);
    expect(result.truncated).toBe(true);
    expect(new TextEncoder().encode(result.content).length).toBeLessThanOrEqual(
      QUICK_LOOK_MAX_BYTES
    );
    expect(result.content.split("\n").length).toBeLessThanOrEqual(QUICK_LOOK_MAX_LINES);
  });
});

describe("formatQuickLookDisplayPath", () => {
  it("preserves Windows separators", () => {
    expect(formatQuickLookDisplayPath(String.raw`C:\Users\Ramez\notes\release.md`)).toBe(
      String.raw`C:\Users\Ramez\notes`
    );
    expect(formatQuickLookDisplayPath("C:\\release.md")).toBe("C:\\");
    expect(formatQuickLookDisplayPath(String.raw`\\server\share\release.md`)).toBe(
      String.raw`\\server\share`
    );
  });

  it("preserves POSIX separators and bare file names", () => {
    expect(formatQuickLookDisplayPath("/home/rmd/notes/release.md")).toBe("/home/rmd/notes");
    expect(formatQuickLookDisplayPath("release.md")).toBe("release.md");
  });
});

describe("isInteractiveControl", () => {
  it("detects buttons and editable fields", () => {
    expect(isInteractiveControl(fakeControl("button"))).toBe(true);
    expect(isInteractiveControl(fakeControl("input"))).toBe(true);
    expect(isInteractiveControl(fakeControl("div", true))).toBe(true);
  });

  it("leaves the dialog surface and non-elements alone", () => {
    expect(isInteractiveControl(fakeControl("div"))).toBe(false);
    expect(isInteractiveControl(null)).toBe(false);
    expect(isInteractiveControl(undefined as unknown as EventTarget | null)).toBe(false);
  });
});

describe("trappedTabTarget", () => {
  const first = fakeControl("button");
  const middle = fakeControl("input");
  const last = fakeControl("button");
  const focusables = [first, middle, last];

  it("cycles from the last to the first and back", () => {
    expect(trappedTabTarget(focusables, last, false)).toBe(first);
    expect(trappedTabTarget(focusables, first, true)).toBe(last);
  });

  it("keeps the browser order inside the dialog", () => {
    expect(trappedTabTarget(focusables, middle, false)).toBeNull();
    expect(trappedTabTarget(focusables, middle, true)).toBeNull();
  });

  it("enters the dialog when focus is outside", () => {
    expect(trappedTabTarget(focusables, fakeControl("div"), false)).toBe(first);
    expect(trappedTabTarget([], first, false)).toBeNull();
  });
});

describe("quickLookEntryHint", () => {
  it("names in-app entry points on Linux and truthful ones elsewhere", () => {
    expect(quickLookEntryHint("linux")).toContain("sidebar or editor");
    for (const platform of ["macos", "windows"] as const) {
      expect(quickLookEntryHint(platform)).toContain("rmd --quick-look file.md");
      expect(quickLookEntryHint(platform)).not.toContain("Explorer");
    }
  });
});

import { describe, expect, it } from "vitest";
import type { OpenDocumentTab } from "./appStore";
import { applyWatcherReload } from "./watcherReload";

function makeTab(overrides: Partial<OpenDocumentTab> = {}): OpenDocumentTab {
  return {
    id: "tab-1",
    name: "note.md",
    path: "/docs/note.md",
    displayPath: "/docs",
    content: "original",
    savedContent: "original",
    updatedAgo: "just now",
    readOnly: false,
    ...overrides,
  };
}

describe("applyWatcherReload", () => {
  it("replaces a clean, unchanged tab with the disk content", () => {
    const other = makeTab({ id: "tab-2", path: "/docs/other.md" });
    const tabs = [makeTab(), other];
    const result = applyWatcherReload(tabs, "tab-1", "original", { content: "from disk" });

    expect(result.conflict).toBeNull();
    expect(result.tabs[0]).toMatchObject({
      content: "from disk",
      savedContent: "from disk",
      updatedAgo: "just now",
    });
    expect(result.tabs[1]).toBe(other);
    // The input is not mutated.
    expect(tabs[0].content).toBe("original");
  });

  it("keeps local edits made during the read and reports a conflict", () => {
    const tabs = [makeTab({ content: "edited", savedContent: "original" })];
    const result = applyWatcherReload(tabs, "tab-1", "original", { content: "from disk" });

    expect(result.tabs).toBe(tabs);
    expect(result.tabs[0].content).toBe("edited");
    expect(result.conflict).toMatchObject({ tabId: "tab-1", kind: "Modified" });
  });

  it("keeps clean content that changed during the read and reports a conflict", () => {
    const tabs = [makeTab({ content: "saved by user", savedContent: "saved by user" })];
    const result = applyWatcherReload(tabs, "tab-1", "original", { content: "from disk" });

    expect(result.tabs).toBe(tabs);
    expect(result.tabs[0].content).toBe("saved by user");
    expect(result.conflict).toMatchObject({ tabId: "tab-1", kind: "Modified" });
  });

  it("reports a Modified conflict when the tab was closed during the read", () => {
    const tabs = [makeTab({ id: "tab-2" })];
    const result = applyWatcherReload(tabs, "tab-1", "original", { content: "from disk" }, {
      path: "/docs/note.md",
      name: "note.md",
    });

    expect(result.tabs).toBe(tabs);
    expect(result.conflict).toEqual({
      tabId: "tab-1",
      path: "/docs/note.md",
      name: "note.md",
      kind: "Modified",
    });
  });

  it("can replace a dirty tab when the user explicitly chose Reload, unless it changed again", () => {
    const dirty = [makeTab({ content: "edited", savedContent: "original" })];
    const reloaded = applyWatcherReload(dirty, "tab-1", "edited", { content: "from disk" }, {
      allowDirty: true,
    });
    expect(reloaded.conflict).toBeNull();
    expect(reloaded.tabs[0]).toMatchObject({ content: "from disk", savedContent: "from disk" });

    const changedAgain = [makeTab({ content: "edited again", savedContent: "original" })];
    const blocked = applyWatcherReload(changedAgain, "tab-1", "edited", { content: "from disk" }, {
      allowDirty: true,
    });
    expect(blocked.tabs).toBe(changedAgain);
    expect(blocked.conflict?.kind).toBe("Modified");
  });
});

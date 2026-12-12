import type { FileConflictState, OpenDocumentTab } from "./appStore";

export interface WatcherReloadOptions {
  /** Details from the tab captured before the async read, used if it vanished. */
  path?: string;
  name?: string;
  /**
   * The user explicitly chose "Reload" on a conflict banner, so a dirty tab is
   * expected. Only content changed while the read was in flight blocks it.
   */
  allowDirty?: boolean;
}

export interface WatcherReloadResult {
  tabs: OpenDocumentTab[];
  conflict: FileConflictState | null;
}

function isDirty(tab: OpenDocumentTab): boolean {
  return tab.content !== tab.savedContent;
}

/**
 * Apply disk content to a tab only when it is still the version the read was
 * started for. Otherwise leave every tab untouched and report a Modified
 * conflict so the caller can surface it instead of silently dropping edits.
 */
export function applyWatcherReload(
  tabs: OpenDocumentTab[],
  id: string,
  captured: string,
  opened: { content: string },
  options: WatcherReloadOptions = {}
): WatcherReloadResult {
  const current = tabs.find((tab) => tab.id === id);
  const path = current?.path ?? options.path ?? id;
  const name = current?.name ?? options.name ?? id;
  const conflict: FileConflictState = { tabId: id, path, name, kind: "Modified" };

  if (!current || (!options.allowDirty && isDirty(current)) || current.content !== captured) {
    return { tabs, conflict };
  }

  return {
    tabs: tabs.map((tab) =>
      tab.id === id
        ? {
            ...tab,
            content: opened.content,
            savedContent: opened.content,
            updatedAgo: "just now",
          }
        : tab
    ),
    conflict: null,
  };
}

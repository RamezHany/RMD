import { describe, expect, it } from "vitest";
import { EditorState, Transaction } from "@codemirror/state";
import { history, undo, undoDepth } from "@codemirror/commands";

// The editor keeps a single CodeMirror history across value syncs. These tests
// pin down the distinction between a user edit and a programmatic whole-document
// sync (a watcher reload or a tab switch driven by the store).
function createState(doc: string): EditorState {
  return EditorState.create({ doc, extensions: [history({ newGroupDelay: 0 })] });
}

function replaceDocument(state: EditorState, doc: string): EditorState {
  return state.update({ changes: { from: 0, to: state.doc.length, insert: doc } }).state;
}

function syncDocument(state: EditorState, doc: string): EditorState {
  return state.update({
    changes: { from: 0, to: state.doc.length, insert: doc },
    selection: { anchor: Math.min(state.selection.main.head, doc.length) },
    annotations: Transaction.addToHistory.of(false),
  }).state;
}

function undoOnce(state: EditorState): EditorState {
  let undone = state;
  undo({
    state,
    dispatch: (tr) => {
      undone = tr.state;
    },
  });
  return undone;
}

describe("whole-document sync and undo history", () => {
  it("does not undo into a programmatic replacement", () => {
    const onDisk = "# original\n";
    const typed = "# typed by user\n";
    let state = createState(onDisk);
    state = replaceDocument(state, typed);
    expect(state.doc.toString()).toBe(typed);

    // The store can push a whole document back into the editor (a reload from
    // disk or another tab becoming active). The sync must not become an undo
    // step of its own, unlike a real user edit.
    state = syncDocument(state, onDisk);
    expect(state.doc.toString()).toBe(onDisk);
    expect(undoDepth(state)).toBe(1);

    // CodeMirror rebases the old edit over the new document instead of
    // discarding it, but undo must never restore the previous document
    // wholesale. The reloaded document remains the visible one.
    state = undoOnce(state);
    expect(state.doc.toString()).not.toBe(typed);
    expect(state.doc.toString().startsWith(onDisk)).toBe(true);
  });

  it("keeps an unannotated whole-document replacement undoable", () => {
    let state = createState("# original\n");
    state = replaceDocument(state, "# typed by user\n");
    state = replaceDocument(state, "# an explicit user replacement\n");
    expect(state.doc.toString()).toBe("# an explicit user replacement\n");

    state = undoOnce(state);
    expect(state.doc.toString()).toBe("# typed by user\n");
  });
});

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorState, Transaction } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { CursorPosition } from "../state/appStore";

export interface CodeEditorHandle {
  jumpToLine: (line: number) => void;
  getScrollRatio: () => number;
  setScrollRatio: (ratio: number) => void;
}

interface CodeEditorProps {
  value: string;
  fontSize: number;
  tabSize: number;
  wordWrap: boolean;
  showLineNumbers: boolean;
  onChange: (value: string) => void;
  onCursorChange: (pos: CursorPosition) => void;
  onScroll?: (ratio: number) => void;
}

const rmdHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: "#2e7cff", fontWeight: "600" },
  { tag: tags.heading1, color: "#2e7cff", fontWeight: "700" },
  { tag: tags.heading2, color: "#2e7cff", fontWeight: "600" },
  { tag: tags.strong, color: "#e6e8ed", fontWeight: "600" },
  { tag: tags.emphasis, color: "#e6e8ed", fontStyle: "italic" },
  { tag: tags.link, color: "#ffa567" },
  { tag: tags.url, color: "#ffa567" },
  { tag: tags.monospace, color: "#7ee787" },
  { tag: tags.processingInstruction, color: "#6e84a3" },
  { tag: tags.meta, color: "#6e84a3" },
  { tag: tags.list, color: "#e6e8ed" },
]);

function buildRmdTheme(fontSize: number) {
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        backgroundColor: "#02122e",
        color: "#e6e8ed",
        fontFamily: "var(--font-mono)",
        fontSize: `${fontSize}px`,
      },
      ".cm-scroller": {
        overflow: "auto",
        fontFamily: "var(--font-mono)",
        lineHeight: "1.65",
        padding: "16px 0",
      },
      ".cm-content": {
        caretColor: "#2e7cff",
        padding: "0 18px",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: "#2e7cff",
        borderLeftWidth: "2px",
      },
      ".cm-gutters": {
        backgroundColor: "#03245c",
        color: "#6e84a3",
        borderRight: "1px solid #25406b",
        minWidth: "56px",
        paddingRight: "6px",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        minWidth: "40px",
        padding: "0 10px 0 8px",
        fontSize: "11.5px",
      },
      ".cm-activeLine": {
        backgroundColor: "rgba(11, 51, 112, 0.55)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "rgba(11, 51, 112, 0.55)",
        color: "#9fb0c9",
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
        backgroundColor: "rgba(46, 124, 255, 0.28)",
      },
    },
    { dark: true }
  );
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { value, fontSize, tabSize, wordWrap, showLineNumbers, onChange, onCursorChange, onScroll },
  ref
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const tabSizeCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  const wrapCompartment = useRef(new Compartment());
  const gutterCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onCursorRef = useRef(onCursorChange);
  const onScrollRef = useRef(onScroll);
  const isInternalSync = useRef(false);

  onChangeRef.current = onChange;
  onCursorRef.current = onCursorChange;
  onScrollRef.current = onScroll;

  useImperativeHandle(ref, () => ({
    jumpToLine(line: number) {
      const view = viewRef.current;
      if (!view) return;
      const clamped = Math.max(1, Math.min(line, view.state.doc.lines));
      const lineObj = view.state.doc.line(clamped);
      view.dispatch({
        selection: { anchor: lineObj.from },
        effects: EditorView.scrollIntoView(lineObj.from, { y: "start", yMargin: 24 }),
      });
      view.focus();
    },
    getScrollRatio() {
      const el = viewRef.current?.scrollDOM;
      if (!el) return 0;
      const max = el.scrollHeight - el.clientHeight;
      return max > 0 ? el.scrollTop / max : 0;
    },
    setScrollRatio(ratio: number) {
      const el = viewRef.current?.scrollDOM;
      if (!el) return;
      const max = el.scrollHeight - el.clientHeight;
      el.scrollTop = Math.max(0, Math.min(1, ratio)) * Math.max(0, max);
    },
  }));

  useEffect(() => {
    if (!hostRef.current) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        gutterCompartment.current.of(showLineNumbers ? lineNumbers() : []),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        markdown(),
        tabSizeCompartment.current.of(EditorState.tabSize.of(tabSize)),
        syntaxHighlighting(rmdHighlightStyle),
        themeCompartment.current.of(buildRmdTheme(fontSize)),
        wrapCompartment.current.of(wordWrap ? EditorView.lineWrapping : []),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        highlightSelectionMatches(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !isInternalSync.current) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const lineObj = update.state.doc.lineAt(head);
            onCursorRef.current({
              line: lineObj.number,
              col: head - lineObj.from + 1,
              lineCount: update.state.doc.lines,
            });
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;

    const reportScroll = () => {
      const el = view.scrollDOM;
      const max = el.scrollHeight - el.clientHeight;
      onScrollRef.current?.(max > 0 ? el.scrollTop / max : 0);
    };
    view.scrollDOM.addEventListener("scroll", reportScroll, { passive: true });

    const head = state.selection.main.head;
    const lineObj = state.doc.lineAt(head);
    onCursorRef.current({
      line: lineObj.number,
      col: head - lineObj.from + 1,
      lineCount: state.doc.lines,
    });

    return () => {
      view.scrollDOM.removeEventListener("scroll", reportScroll);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      const prevHead = view.state.selection.main.head;
      isInternalSync.current = true;
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        selection: {
          anchor: Math.min(prevHead, value.length),
        },
        // A value arriving from outside the editor is a sync, not an edit.
        // Keeping it out of history prevents undoing into another document.
        annotations: Transaction.addToHistory.of(false),
      });
      isInternalSync.current = false;
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        tabSizeCompartment.current.reconfigure(EditorState.tabSize.of(tabSize)),
        themeCompartment.current.reconfigure(buildRmdTheme(fontSize)),
        wrapCompartment.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
        gutterCompartment.current.reconfigure(showLineNumbers ? lineNumbers() : []),
      ],
    });
  }, [fontSize, tabSize, wordWrap, showLineNumbers]);

  useEffect(() => {
    const onFind = () => {
      const view = viewRef.current;
      if (!view) return;
      openSearchPanel(view);
      view.focus();
    };
    window.addEventListener("rmd://find-in-file", onFind);
    return () => window.removeEventListener("rmd://find-in-file", onFind);
  }, []);

  return <div ref={hostRef} className="codemirror-host" />;
});

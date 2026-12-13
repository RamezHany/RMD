import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { HeadingItem, resolveAssetUrl } from "../lib/bridge";
import { createWriteEditorExtensions, getEditorMarkdown } from "../lib/writeEditor/extensions";
import { preferOriginalWhenRoundTripUnchanged } from "../lib/writeEditor/roundTripGuard";
import { useAppState } from "../state/appStore";
import { Sidebar } from "./Sidebar";
import { SidebarOpenTab } from "./SidebarOpenTab";

interface WriteModeEditorProps {
  onSelectHeading: (heading: HeadingItem) => void;
}

export interface WriteModeEditorHandle {
  scrollToHeading: (heading: HeadingItem) => void;
}

const BLOCK_OPTIONS = ["Heading 1", "Heading 2", "Heading 3", "Body text", "Quote"] as const;
const ZOOM_OPTIONS = ["90%", "100%", "110%", "125%"];

type MarkName = "bold" | "italic" | "underline" | "strike" | "code" | "link";

function isExternalImageSrc(src: string): boolean {
  return /^(https?:|data:|asset:|blob:|file:|mailto:|tel:)/i.test(src);
}

function isAbsoluteFsPath(src: string): boolean {
  return src.startsWith("/") || /^[A-Za-z]:[\\/]/.test(src) || src.startsWith("\\\\");
}

function documentDir(path: string | undefined): string | null {
  if (!path || path.startsWith("sample://") || path.startsWith("untitled://")) return null;
  const unix = path.lastIndexOf("/");
  const win = path.lastIndexOf("\\");
  const idx = Math.max(unix, win);
  if (idx <= 0) return null;
  return path.slice(0, idx);
}

function joinFsPath(baseDir: string, relative: string): string {
  const sep = baseDir.includes("\\") ? "\\" : "/";
  const isUnc = baseDir.startsWith("\\\\");
  const driveMatch = baseDir.match(/^[A-Za-z]:/);
  const isAbsolute = baseDir.startsWith("/") || isUnc || !!driveMatch;
  const root = isUnc ? "\\\\" : driveMatch ? `${driveMatch[0]}${sep}` : isAbsolute ? sep : "";
  const baseWithoutRoot = driveMatch ? baseDir.slice(2) : isUnc ? baseDir.slice(2) : baseDir;
  const stack = baseWithoutRoot.split(/[\\/]+/).filter(Boolean);
  for (const part of relative.split(/[\\/]+/)) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(part);
  }
  return `${root}${stack.join(sep)}`;
}

export const WriteModeEditor = forwardRef<WriteModeEditorHandle, WriteModeEditorProps>(
  function WriteModeEditor({ onSelectHeading }, ref) {
  const { activeTab, updateActiveContent, setCursor, settings } = useAppState();
  // Tiptap keeps the callback it was created with; route through a ref so edits
  // always reach the current store action.
  const updateActiveContentRef = useRef(updateActiveContent);
  updateActiveContentRef.current = updateActiveContent;
  const applyingExternalRef = useRef(false);
  const lastEmittedRef = useRef<string>(activeTab?.content ?? "");
  const baselineSourceRef = useRef<string>(activeTab?.content ?? "");
  const baselineSerializedRef = useRef<string>(activeTab?.content ?? "");
  const activePathRef = useRef<string | undefined>(activeTab?.path);
  activePathRef.current = activeTab?.path;

  const [activeBlock, setActiveBlock] = useState("Heading 1");
  const [blockMenuOpen, setBlockMenuOpen] = useState(false);
  const [zoom, setZoom] = useState("100%");
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [markState, setMarkState] = useState({
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    code: false,
    link: false,
    h1: false,
    h2: false,
    h3: false,
    bullet: false,
    ordered: false,
    quote: false,
  });

  const value = activeTab?.content ?? "";
  const docTitle = activeTab?.name.replace(/\.md$/i, "") ?? "README";
  const hasUnsavedEdits = !!activeTab && activeTab.content !== activeTab.savedContent;
  const assetUrlCache = useRef(new Map<string, string>());
  const resolveImageSrc = useCallback(async (src: string): Promise<string | null> => {
    if (!src || isExternalImageSrc(src)) return null;
    const cacheKey = `${activePathRef.current ?? ""}\u0000${src}`;
    const cached = assetUrlCache.current.get(cacheKey);
    if (cached !== undefined) return cached;
    try {
      const baseDir = documentDir(activePathRef.current);
      const absolute = isAbsoluteFsPath(src) ? src : baseDir ? joinFsPath(baseDir, src) : null;
      if (!absolute) return null;
      // The backend only returns paths inside directories registered when the
      // document/workspace was opened. Everything else stays blocked.
      const allowed = await resolveAssetUrl(absolute, baseDir);
      if (!allowed) return null;
      const converted = convertFileSrc(allowed);
      assetUrlCache.current.set(cacheKey, converted);
      return converted;
    } catch {
      return null;
    }
  }, []);
  const rewriteRelativeImageSources = useCallback(
    (root: Element | null | undefined) => {
      if (!root) return;
      for (const node of root.querySelectorAll("img[src]")) {
        const raw = node.getAttribute("src");
        if (!raw || isExternalImageSrc(raw)) continue;
        void resolveImageSrc(raw).then((resolved) => {
          if (resolved && resolved !== raw) node.setAttribute("src", resolved);
        });
      }
    },
    [resolveImageSrc]
  );

  const refreshMarkState = useCallback((editorInstance: NonNullable<ReturnType<typeof useEditor>>) => {
    setMarkState({
      bold: editorInstance.isActive("bold"),
      italic: editorInstance.isActive("italic"),
      underline: editorInstance.isActive("underline"),
      strike: editorInstance.isActive("strike"),
      code: editorInstance.isActive("code"),
      link: editorInstance.isActive("link"),
      h1: editorInstance.isActive("heading", { level: 1 }),
      h2: editorInstance.isActive("heading", { level: 2 }),
      h3: editorInstance.isActive("heading", { level: 3 }),
      bullet: editorInstance.isActive("bulletList"),
      ordered: editorInstance.isActive("orderedList"),
      quote: editorInstance.isActive("blockquote"),
    });
    if (editorInstance.isActive("heading", { level: 1 })) setActiveBlock("Heading 1");
    else if (editorInstance.isActive("heading", { level: 2 })) setActiveBlock("Heading 2");
    else if (editorInstance.isActive("heading", { level: 3 })) setActiveBlock("Heading 3");
    else if (editorInstance.isActive("blockquote")) setActiveBlock("Quote");
    else setActiveBlock("Body text");
  }, []);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: createWriteEditorExtensions(),
    content: value,
    editorProps: {
      attributes: {
        class: "markdown-paper write-tiptap-surface",
        spellcheck: "false",
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (applyingExternalRef.current) return;
      const markdown = getEditorMarkdown(ed as { storage: { markdown?: { getMarkdown?: () => string } } });
      const emitted = preferOriginalWhenRoundTripUnchanged(
        markdown,
        baselineSerializedRef.current,
        baselineSourceRef.current
      );
      lastEmittedRef.current = emitted;
      updateActiveContentRef.current(emitted);
      const { from } = ed.state.selection;
      const text = ed.state.doc.textBetween(0, from, "\n", "\n");
      const lines = text.split("\n");
      setCursor({
        line: lines.length,
        col: (lines[lines.length - 1]?.length ?? 0) + 1,
        lineCount: ed.state.doc.textBetween(0, ed.state.doc.content.size, "\n", "\n").split("\n").length,
      });
    },
    onSelectionUpdate: ({ editor: ed }) => {
      refreshMarkState(ed);
    },
    onTransaction: ({ editor: ed, transaction }) => {
      // #171: don't run DOM work for selection-only or highlight transactions.
      // Image sources are rewritten by the effect below when content settles.
      if (transaction.docChanged) refreshMarkState(ed);
    },
  });

  // #236: expose a heading-navigation path for the shared sidebar outline.
  useImperativeHandle(
    ref,
    () => ({
      scrollToHeading: (heading: HeadingItem) => {
        if (!editor) return;
        let found = false;
        editor.state.doc.descendants((node, pos) => {
          if (found) return false;
          if (
            node.type.name === "heading" &&
            node.attrs.level === heading.level &&
            node.textContent.trim() === heading.text.trim()
          ) {
            const dom = editor.view.nodeDOM(pos);
            if (dom instanceof HTMLElement) {
              dom.scrollIntoView({ behavior: "smooth", block: "start" });
            }
            editor.commands.setTextSelection(pos + 1);
            found = true;
            return false;
          }
          return true;
        });
      },
    }),
    [editor]
  );

  useEffect(() => {
    if (!editor) return;
    if (value === lastEmittedRef.current) return;
    const current = getEditorMarkdown(editor as { storage: { markdown?: { getMarkdown?: () => string } } });
    if (current === value) {
      baselineSourceRef.current = value;
      baselineSerializedRef.current = current;
      lastEmittedRef.current = value;
      return;
    }
    applyingExternalRef.current = true;
    editor.commands.setContent(value);
    const baselineSerialized = getEditorMarkdown(editor as { storage: { markdown?: { getMarkdown?: () => string } } });
    baselineSourceRef.current = value;
    baselineSerializedRef.current = baselineSerialized;
    lastEmittedRef.current = value;
    requestAnimationFrame(() => {
      applyingExternalRef.current = false;
    });
  }, [editor, value, activeTab?.id]);

  useEffect(() => {
    if (!editor) return;
    rewriteRelativeImageSources(editor.view.dom);
  }, [editor, value, rewriteRelativeImageSources]);

  const toggleMark = (mark: MarkName) => {
    if (!editor) return;
    if (mark === "link") {
      const prev = editor.getAttributes("link").href as string | undefined;
      const href = window.prompt("Link URL", prev ?? "https://");
      if (href === null) return;
      if (href.trim() === "") {
        editor.chain().focus().extendMarkRange("link").unsetLink().run();
      } else {
        editor.chain().focus().extendMarkRange("link").setLink({ href: href.trim() }).run();
      }
      return;
    }
    editor.chain().focus().toggleMark(mark).run();
  };

  const setHeading = (level: 1 | 2 | 3 | 0) => {
    if (!editor) return;
    if (level === 0) {
      editor.chain().focus().setParagraph().run();
      setActiveBlock("Body text");
      return;
    }
    editor.chain().focus().toggleHeading({ level }).run();
    setActiveBlock(`Heading ${level}`);
  };

  const insertImage = () => {
    if (!editor) return;
    const src = window.prompt("Image path or URL", "./assets/badge.svg");
    if (!src) return;
    editor.chain().focus().setImage({ src, alt: "image" }).run();
  };

  const insertTable = () => {
    if (!editor) return;
    editor.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run();
  };

  const insertCodeBlock = () => {
    if (!editor) return;
    editor.chain().focus().toggleCodeBlock().run();
  };

  const zoomScale = parseInt(zoom, 10) / 100;

  return (
    <div className="editor-workspace">
      <div className="write-toolbar">
        <div className="write-toolbar-group">
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="write-block-select"
              onClick={() => setBlockMenuOpen((p) => !p)}
            >
              <span>{activeBlock}</span>
              <span>▾</span>
            </button>
            {blockMenuOpen && (
              <div className="app-menu-dropdown" style={{ top: 32, left: 0, width: 150 }}>
                {BLOCK_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className="app-menu-item"
                    onClick={() => {
                      setActiveBlock(opt);
                      setBlockMenuOpen(false);
                      if (opt === "Heading 1") setHeading(1);
                      if (opt === "Heading 2") setHeading(2);
                      if (opt === "Heading 3") setHeading(3);
                      if (opt === "Body text") setHeading(0);
                      if (opt === "Quote") editor?.chain().focus().toggleBlockquote().run();
                    }}
                  >
                    <span>{opt}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className={`write-tool-btn ${markState.bold ? "write-tool-btn--active" : ""}`}
            title="Bold"
            onClick={() => toggleMark("bold")}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className={`write-tool-btn ${markState.italic ? "write-tool-btn--active" : ""}`}
            title="Italic"
            onClick={() => toggleMark("italic")}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            className={`write-tool-btn ${markState.underline ? "write-tool-btn--active" : ""}`}
            title="Underline"
            onClick={() => toggleMark("underline")}
          >
            <span style={{ textDecoration: "underline" }}>U</span>
          </button>
          <button
            type="button"
            className={`write-tool-btn ${markState.strike ? "write-tool-btn--active" : ""}`}
            title="Strikethrough"
            onClick={() => toggleMark("strike")}
          >
            <span style={{ textDecoration: "line-through" }}>S</span>
          </button>

          <span className="write-toolbar-sep" />

          <button
            type="button"
            className={`write-tool-btn ${markState.h1 ? "write-tool-btn--active" : ""}`}
            onClick={() => setHeading(1)}
          >
            H1
          </button>
          <button
            type="button"
            className={`write-tool-btn ${markState.h2 ? "write-tool-btn--active" : ""}`}
            onClick={() => setHeading(2)}
          >
            H2
          </button>
          <button
            type="button"
            className={`write-tool-btn ${markState.h3 ? "write-tool-btn--active" : ""}`}
            onClick={() => setHeading(3)}
          >
            H3
          </button>

          <span className="write-toolbar-sep" />

          <button
            type="button"
            className={`write-tool-btn ${markState.bullet ? "write-tool-btn--active" : ""}`}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            • List
          </button>
          <button
            type="button"
            className={`write-tool-btn ${markState.ordered ? "write-tool-btn--active" : ""}`}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            1. List
          </button>
          <button
            type="button"
            className={`write-tool-btn ${markState.quote ? "write-tool-btn--active" : ""}`}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          >
            ❝ Quote
          </button>

          <span className="write-toolbar-sep" />

          <button type="button" className={`write-tool-btn ${markState.link ? "write-tool-btn--active" : ""}`} onClick={() => toggleMark("link")}>
            Link
          </button>
          <button type="button" className="write-tool-btn" onClick={insertImage}>
            Image
          </button>
          <button type="button" className="write-tool-btn" onClick={insertTable}>
            Table
          </button>
          <button
            type="button"
            className={`write-tool-btn ${markState.code ? "write-tool-btn--active" : ""}`}
            onClick={() => toggleMark("code")}
          >
            Code
          </button>
          <button type="button" className="write-tool-btn" onClick={insertCodeBlock} title="Code block">
            {"</>"}
          </button>
        </div>

        <div className="write-toolbar-group">
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="write-zoom-btn"
              onClick={() => setZoomMenuOpen((p) => !p)}
            >
              {zoom} ▾
            </button>
            {zoomMenuOpen && (
              <div className="app-menu-dropdown" style={{ top: 28, right: 0, left: "auto", width: 100 }}>
                {ZOOM_OPTIONS.map((z) => (
                  <button
                    key={z}
                    type="button"
                    className="app-menu-item"
                    onClick={() => {
                      setZoom(z);
                      setZoomMenuOpen(false);
                    }}
                  >
                    <span>{z}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="editor-main">
        {settings.sidebarOpen ? (
          <Sidebar onSelectHeading={onSelectHeading} />
        ) : (
          <SidebarOpenTab />
        )}
        <div className="write-canvas">
          <div className="write-sheet" style={{ transform: `scale(${zoomScale})` }}>
            <div className="write-sheet-meta">
              <span dir="auto" className="bidi-isolate" title={docTitle}>
                {docTitle}
              </span>
              {hasUnsavedEdits && (
                <>
                  {" · "}
                  <span dir="auto" className="bidi-isolate">
                    edited {activeTab?.updatedAgo ?? "just now"}
                  </span>
                </>
              )}
              {" · Write mode"}
              {activeTab?.readOnly ? " · Read-only — use Save As to edit a copy" : ""}
            </div>
            {editor && (
              <BubbleMenu
                editor={editor}
                className="write-bubble-menu"
                options={{ placement: "top" }}
              >
                <button
                  type="button"
                  className={`write-tool-btn ${markState.bold ? "write-tool-btn--active" : ""}`}
                  onClick={() => toggleMark("bold")}
                >
                  <strong>B</strong>
                </button>
                <button
                  type="button"
                  className={`write-tool-btn ${markState.italic ? "write-tool-btn--active" : ""}`}
                  onClick={() => toggleMark("italic")}
                >
                  <em>I</em>
                </button>
                <button
                  type="button"
                  className={`write-tool-btn ${markState.underline ? "write-tool-btn--active" : ""}`}
                  onClick={() => toggleMark("underline")}
                >
                  <span style={{ textDecoration: "underline" }}>U</span>
                </button>
                <button
                  type="button"
                  className={`write-tool-btn ${markState.strike ? "write-tool-btn--active" : ""}`}
                  onClick={() => toggleMark("strike")}
                >
                  <span style={{ textDecoration: "line-through" }}>S</span>
                </button>
                <button
                  type="button"
                  className={`write-tool-btn ${markState.h1 ? "write-tool-btn--active" : ""}`}
                  onClick={() => setHeading(1)}
                >
                  H1
                </button>
                <button
                  type="button"
                  className={`write-tool-btn ${markState.h2 ? "write-tool-btn--active" : ""}`}
                  onClick={() => setHeading(2)}
                >
                  H2
                </button>
                <button
                  type="button"
                  className={`write-tool-btn ${markState.h3 ? "write-tool-btn--active" : ""}`}
                  onClick={() => setHeading(3)}
                >
                  H3
                </button>
                <button
                  type="button"
                  className={`write-tool-btn ${markState.link ? "write-tool-btn--active" : ""}`}
                  onClick={() => toggleMark("link")}
                >
                  Link
                </button>
              </BubbleMenu>
            )}
            <EditorContent editor={editor} />
          </div>
        </div>
      </div>
    </div>
  );
  }
);

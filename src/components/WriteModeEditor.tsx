import { useEffect, useRef, useState } from "react";
import { HeadingItem } from "../lib/bridge";
import { useAppState } from "../state/appStore";
import { Sidebar } from "./Sidebar";

interface WriteModeEditorProps {
  onSelectHeading: (heading: HeadingItem) => void;
}

const BLOCK_OPTIONS = ["Heading 1", "Heading 2", "Heading 3", "Body text", "Quote"];
const ZOOM_OPTIONS = ["90%", "100%", "110%", "125%"];

/**
 * Lightweight DOM-to-Markdown serializer for basic Write mode inline edits.
 * TODO(issue): Replace with full ProseMirror/TipTap bidirectional Markdown AST editor.
 */
function serializeDomToMarkdown(root: HTMLElement): string {
  const serializeInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ?? "";
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const inner = Array.from(el.childNodes).map(serializeInline).join("");
    if (tag === "strong" || tag === "b") return `**${inner}**`;
    if (tag === "em" || tag === "i") return `*${inner}*`;
    if (tag === "u") return `<u>${inner}</u>`;
    if (tag === "del" || tag === "s") return `~~${inner}~~`;
    if (tag === "code") return `\`${inner}\``;
    if (tag === "a") return `[${inner}](${el.getAttribute("href") ?? ""})`;
    if (tag === "img") return `![${el.getAttribute("alt") ?? ""}](${el.getAttribute("src") ?? ""})`;
    if (tag === "br") return "\n";
    return inner;
  };

  const blocks: string[] = [];
  for (const child of Array.from(root.children)) {
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === "h1") {
      blocks.push(`# ${serializeInline(el).trim()}`);
    } else if (tag === "h2") {
      blocks.push(`## ${serializeInline(el).trim()}`);
    } else if (tag === "h3") {
      blocks.push(`### ${serializeInline(el).trim()}`);
    } else if (tag === "p") {
      blocks.push(serializeInline(el).trim());
    } else if (tag === "blockquote") {
      blocks.push(`> ${el.textContent?.trim() ?? ""}`);
    } else if (tag === "pre") {
      const codeEl = el.querySelector("code");
      const langClass = codeEl?.className.match(/language-(\w+)/)?.[1] ?? "";
      blocks.push(`\`\`\`${langClass}\n${(codeEl?.textContent ?? el.textContent ?? "").trimEnd()}\n\`\`\``);
    } else if (tag === "ul") {
      const items = Array.from(el.querySelectorAll(":scope > li")).map((li) => {
        if (li.classList.contains("task-list-item")) {
          const checked = !!li.querySelector(".task-check");
          const label = Array.from(li.childNodes)
            .filter((n) => !(n instanceof HTMLElement && (n.classList.contains("task-check") || n.classList.contains("task-box"))))
            .map(serializeInline)
            .join("")
            .trim();
          return `- [${checked ? "x" : " "}] ${label}`;
        }
        return `- ${serializeInline(li).trim()}`;
      });
      blocks.push(items.join("\n"));
    } else if (tag === "ol") {
      const items = Array.from(el.querySelectorAll(":scope > li")).map(
        (li, idx) => `${idx + 1}. ${serializeInline(li).trim()}`
      );
      blocks.push(items.join("\n"));
    } else if (tag === "table") {
      const headerCells = Array.from(el.querySelectorAll("thead th")).map((th) => th.textContent?.trim() ?? "");
      const bodyRows = Array.from(el.querySelectorAll("tbody tr")).map((tr) =>
        Array.from(tr.querySelectorAll("td")).map((td) => td.textContent?.trim() ?? "")
      );
      if (headerCells.length > 0) {
        const sep = headerCells.map(() => "---");
        const lines = [
          `| ${headerCells.join(" | ")} |`,
          `|${sep.join("|")}|`,
          ...bodyRows.map((r) => `| ${r.join(" | ")} |`),
        ];
        blocks.push(lines.join("\n"));
      }
    } else if (tag === "hr") {
      blocks.push("---");
    } else {
      const text = serializeInline(el).trim();
      if (text) blocks.push(text);
    }
  }
  return blocks.join("\n\n") + "\n";
}

export function WriteModeEditor({ onSelectHeading }: WriteModeEditorProps) {
  const { activeTab, updateActiveContent, setCursor, renderedHtml } = useAppState();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sheetContentRef = useRef<HTMLDivElement>(null);
  const isEditingSheetRef = useRef(false);

  const [activeBlock, setActiveBlock] = useState("Heading 1");
  const [blockMenuOpen, setBlockMenuOpen] = useState(false);
  const [zoom, setZoom] = useState("100%");
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [rawSourceMode, setRawSourceMode] = useState(false);

  const value = activeTab?.content ?? "";
  const docTitle = activeTab?.name.replace(/\.md$/i, "") ?? "README";

  // Inject meta subtitle right below the first H1 to match Figma 21:455
  const metaHtml = `<div class="write-sheet-meta">${docTitle} · edited ${activeTab?.updatedAgo ?? "just now"} · Write mode</div>`;
  const formattedSheetHtml = (() => {
    const h1End = renderedHtml.indexOf("</h1>");
    if (h1End !== -1) {
      return renderedHtml.slice(0, h1End + 5) + metaHtml + renderedHtml.slice(h1End + 5);
    }
    return metaHtml + renderedHtml;
  })();

  useEffect(() => {
    const el = sheetContentRef.current;
    if (!el || rawSourceMode || isEditingSheetRef.current) return;
    if (el.innerHTML !== formattedSheetHtml) {
      el.innerHTML = formattedSheetHtml;
    }
  }, [formattedSheetHtml, rawSourceMode, activeTab?.id]);

  const syncFromSheet = () => {
    const el = sheetContentRef.current;
    if (!el) return;
    isEditingSheetRef.current = true;
    const cloned = el.cloneNode(true) as HTMLElement;
    cloned.querySelectorAll(".write-sheet-meta").forEach((m) => m.remove());
    updateActiveContent(serializeDomToMarkdown(cloned));
    requestAnimationFrame(() => {
      isEditingSheetRef.current = false;
    });
  };

  const applyWrap = (prefix: string, suffix = prefix, placeholder = "text", execCmd?: string) => {
    if (!rawSourceMode && sheetContentRef.current && execCmd) {
      sheetContentRef.current.focus();
      document.execCommand(execCmd, false);
      syncFromSheet();
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || placeholder;
    const next = value.slice(0, start) + prefix + selected + suffix + value.slice(end);
    updateActiveContent(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    });
  };

  const applyLinePrefix = (prefix: string, blockTag?: string) => {
    if (!rawSourceMode && sheetContentRef.current && blockTag) {
      sheetContentRef.current.focus();
      document.execCommand("formatBlock", false, blockTag);
      syncFromSheet();
      return;
    }
    if (!rawSourceMode) {
      updateActiveContent(`${value.trimEnd()}\n\n${prefix}New item\n`);
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const next = value.slice(0, lineStart) + prefix + value.slice(lineStart);
    updateActiveContent(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length);
    });
  };

  const insertSnippet = (snippet: string) => {
    if (!rawSourceMode) {
      updateActiveContent(`${value.trimEnd()}\n${snippet}`);
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = value.slice(0, start) + snippet + value.slice(end);
    updateActiveContent(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  const updateCursorFromTextarea = () => {
    const el = textareaRef.current;
    if (!el) return;
    const pos = el.selectionStart;
    const upToPos = value.slice(0, pos);
    const lines = upToPos.split("\n");
    setCursor({
      line: lines.length,
      col: lines[lines.length - 1].length + 1,
      lineCount: value.split("\n").length,
    });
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
                      if (opt === "Heading 1") applyLinePrefix("# ", "H1");
                      if (opt === "Heading 2") applyLinePrefix("## ", "H2");
                      if (opt === "Heading 3") applyLinePrefix("### ", "H3");
                      if (opt === "Body text") applyLinePrefix("", "P");
                      if (opt === "Quote") applyLinePrefix("> ", "BLOCKQUOTE");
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
            className="write-tool-btn write-tool-btn--active"
            title="Bold"
            onClick={() => applyWrap("**", "**", "bold", "bold")}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className="write-tool-btn"
            title="Italic"
            onClick={() => applyWrap("*", "*", "italic", "italic")}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            className="write-tool-btn"
            title="Underline"
            onClick={() => applyWrap("<u>", "</u>", "text", "underline")}
          >
            <span style={{ textDecoration: "underline" }}>U</span>
          </button>
          <button
            type="button"
            className="write-tool-btn"
            title="Strikethrough"
            onClick={() => applyWrap("~~", "~~", "text", "strikeThrough")}
          >
            <span style={{ textDecoration: "line-through" }}>S</span>
          </button>

          <span className="write-toolbar-sep" />

          <button
            type="button"
            className={`write-tool-btn ${activeBlock === "Heading 1" ? "write-tool-btn--active" : ""}`}
            onClick={() => {
              setActiveBlock("Heading 1");
              applyLinePrefix("# ", "H1");
            }}
          >
            H1
          </button>
          <button
            type="button"
            className={`write-tool-btn ${activeBlock === "Heading 2" ? "write-tool-btn--active" : ""}`}
            onClick={() => {
              setActiveBlock("Heading 2");
              applyLinePrefix("## ", "H2");
            }}
          >
            H2
          </button>
          <button
            type="button"
            className={`write-tool-btn ${activeBlock === "Heading 3" ? "write-tool-btn--active" : ""}`}
            onClick={() => {
              setActiveBlock("Heading 3");
              applyLinePrefix("### ", "H3");
            }}
          >
            H3
          </button>

          <span className="write-toolbar-sep" />

          <button
            type="button"
            className="write-tool-btn"
            onClick={() => applyLinePrefix("- ")}
          >
            • List
          </button>
          <button
            type="button"
            className="write-tool-btn"
            onClick={() => applyLinePrefix("1. ")}
          >
            1. List
          </button>
          <button
            type="button"
            className="write-tool-btn"
            onClick={() => applyLinePrefix("> ", "BLOCKQUOTE")}
          >
            ❝ Quote
          </button>

          <span className="write-toolbar-sep" />

          <button
            type="button"
            className="write-tool-btn"
            onClick={() => applyWrap("[", "](https://example.com)", "link text")}
          >
            Link
          </button>
          <button
            type="button"
            className="write-tool-btn"
            onClick={() => insertSnippet("\n![alt text](/badges/build-passing.svg)\n")}
          >
            Image
          </button>
          <button
            type="button"
            className="write-tool-btn"
            onClick={() =>
              insertSnippet("\n| Column 1 | Column 2 |\n|---|---|\n| Value | Value |\n")
            }
          >
            Table
          </button>
          <button
            type="button"
            className="write-tool-btn"
            onClick={() => applyWrap("`", "`", "code")}
          >
            Code
          </button>
        </div>

        <div className="write-toolbar-group">
          <button
            type="button"
            className={`write-tool-btn ${rawSourceMode ? "write-tool-btn--active" : ""}`}
            onClick={() => setRawSourceMode((p) => !p)}
            title="Toggle raw Markdown source inside sheet"
          >
            {rawSourceMode ? "Rich" : "Source"}
          </button>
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
        <Sidebar onSelectHeading={onSelectHeading} />
        <div className="write-canvas">
          <div
            className="write-sheet"
            style={{ transform: `scale(${zoomScale})` }}
          >
            {rawSourceMode ? (
              <>
                <h1 style={{ margin: 0, fontSize: 30, fontWeight: 700, color: "var(--paper-text)" }}>
                  {docTitle}
                </h1>
                <div className="write-sheet-meta">
                  {docTitle} · edited {activeTab?.updatedAgo ?? "just now"} · Write mode
                </div>
                <textarea
                  ref={textareaRef}
                  className="write-editor-area"
                  value={value}
                  onChange={(e) => {
                    updateActiveContent(e.target.value);
                    updateCursorFromTextarea();
                  }}
                  onClick={updateCursorFromTextarea}
                  onKeyUp={updateCursorFromTextarea}
                  spellCheck={false}
                />
              </>
            ) : (
              <div
                ref={sheetContentRef}
                className="markdown-paper"
                style={{ background: "transparent", padding: 0, outline: "none" }}
                contentEditable
                suppressContentEditableWarning
                onInput={syncFromSheet}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

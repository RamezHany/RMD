import StarterKit from "@tiptap/starter-kit";
import HardBreak from "@tiptap/extension-hard-break";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Markdown } from "tiptap-markdown";
import { CodeHighlight } from "./highlight";

// #53: keep soft newlines. breaks:true → hardBreak nodes; serialize as `\n` (not `\\\n`).
// Docs: https://github.com/aguingand/tiptap-markdown#api
const SoftBreakHardBreak = HardBreak.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (text: string) => void; inTable?: boolean }, node: { type: { name: string } }, parent: { childCount: number; child: (i: number) => { type: { name: string } } }, index: number) {
          for (let i = index + 1; i < parent.childCount; i += 1) {
            if (parent.child(i).type !== node.type) {
              state.write(state.inTable ? "<br>" : "\n");
              return;
            }
          }
        },
        parse: {},
      },
    };
  },
});

export function createWriteEditorExtensions() {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      hardBreak: false,
      codeBlock: {
        HTMLAttributes: {
          class: "language-text",
        },
      },
    }),
    SoftBreakHardBreak,
    Underline,
    Link.configure({
      openOnClick: false,
      autolink: true,
      HTMLAttributes: {
        rel: "noopener noreferrer",
      },
    }),
    Image.configure({
      allowBase64: true,
    }),
    Placeholder.configure({
      placeholder: "Start writing your README…",
    }),
    Table.configure({
      resizable: false,
    }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({
      nested: true,
    }),
    CodeHighlight,
    Markdown.configure({
      html: true,
      transformPastedText: true,
      transformCopiedText: true,
      breaks: true,
    }),
  ];
}

export function getEditorMarkdown(editor: { storage: { markdown?: { getMarkdown?: () => string } } }): string {
  return editor.storage.markdown?.getMarkdown?.() ?? "";
}

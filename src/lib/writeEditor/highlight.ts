import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import json from "highlight.js/lib/languages/json";
import rust from "highlight.js/lib/languages/rust";
import python from "highlight.js/lib/languages/python";
import bash from "highlight.js/lib/languages/bash";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";

const LANGUAGES: Record<string, string> = {
  js: "javascript",
  javascript: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  typescript: "typescript",
  json: "json",
  rust: "rust",
  rs: "rust",
  py: "python",
  python: "python",
  sh: "bash",
  bash: "bash",
  shell: "bash",
  html: "xml",
  xml: "xml",
  css: "css",
};

for (const language of [
  ["javascript", javascript],
  ["typescript", typescript],
  ["json", json],
  ["rust", rust],
  ["python", python],
  ["bash", bash],
  ["xml", xml],
  ["css", css],
] as const) {
  if (!hljs.getLanguage(language[0])) hljs.registerLanguage(language[0], language[1]);
}
for (const [alias, language] of Object.entries(LANGUAGES)) {
  if (hljs.getLanguage(language) && !hljs.getLanguage(alias)) {
    hljs.registerAliases(alias, { languageName: language });
  }
}

interface Token {
  from: number;
  to: number;
  className: string;
}

/** Convert highlighted HTML back into plain-text offsets for ProseMirror decorations. */
function highlightTokens(code: string, language: string | null | undefined): Token[] {
  const resolved = language ? LANGUAGES[language.toLowerCase()] ?? language.toLowerCase() : "";
  if (!resolved || !hljs.getLanguage(resolved)) return [];
  let html: string;
  try {
    html = hljs.highlight(code, { language: resolved, ignoreIllegals: true }).value;
  } catch {
    return [];
  }

  const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html").body
    .firstElementChild;
  if (!parsed) return [];

  const tokens: Token[] = [];
  let offset = 0;
  const walk = (node: Node, classes: string[]) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      if (classes.length > 0 && text.length > 0) {
        tokens.push({ from: offset, to: offset + text.length, className: classes.join(" ") });
      }
      offset += text.length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as HTMLElement;
    const next = element.className
      ? [...classes, ...element.className.split(/\s+/).filter(Boolean)]
      : classes;
    element.childNodes.forEach((child) => walk(child, next));
  };
  parsed.childNodes.forEach((child) => walk(child, []));
  return tokens;
}

function buildDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return;
    const start = pos + 1;
    const end = start + node.content.size;
    const language = node.attrs.language as string | null | undefined;
    for (const token of highlightTokens(node.textContent, language)) {
      const from = start + token.from;
      const to = Math.min(end, start + token.to);
      if (to > from) {
        decorations.push(Decoration.inline(from, to, { class: token.className }));
      }
    }
  });
  return DecorationSet.create(doc, decorations);
}

const highlightKey = new PluginKey<DecorationSet>("rmdCodeHighlight");

/** Syntax highlighting for fenced code blocks in Write mode, without changing the document. */
export const CodeHighlight = Extension.create({
  name: "rmdCodeHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: highlightKey,
        state: {
          init: (_config, state) => buildDecorations(state.doc),
          apply: (transaction, previous) =>
            transaction.docChanged ? buildDecorations(transaction.doc) : previous,
        },
        props: {
          decorations: (state) => highlightKey.getState(state) ?? null,
        },
      }),
    ];
  },
});

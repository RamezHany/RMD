import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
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

interface Range {
  from: number;
  to: number;
}

// #171: tokenization (hljs + DOMParser) is by far the most expensive part of
// highlighting. Cache it by (language, code) so an untouched code block is
// never re-highlighted when the user types in another block.
const tokenCache = new Map<string, Token[]>();
const TOKEN_CACHE_LIMIT = 256;

function resolveLanguage(language: string | null | undefined): string {
  return language ? LANGUAGES[language.toLowerCase()] ?? language.toLowerCase() : "";
}

/** Convert highlighted HTML back into plain-text offsets for ProseMirror decorations. */
function highlightTokens(code: string, language: string | null | undefined): Token[] {
  const resolved = resolveLanguage(language);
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

function getTokens(code: string, language: string | null | undefined): Token[] {
  const key = `${resolveLanguage(language)}\u0000${code}`;
  const cached = tokenCache.get(key);
  if (cached) return cached;
  const tokens = highlightTokens(code, language);
  if (tokenCache.size >= TOKEN_CACHE_LIMIT) {
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
  tokenCache.set(key, tokens);
  return tokens;
}

function pushBlockDecorations(
  decorations: Decoration[],
  pos: number,
  node: ProseMirrorNode
): void {
  if (node.type.name !== "codeBlock") return;
  const start = pos + 1;
  const end = start + node.content.size;
  const language = node.attrs.language as string | null | undefined;
  for (const token of getTokens(node.textContent, language)) {
    const from = start + token.from;
    const to = Math.min(end, start + token.to);
    if (to > from) {
      decorations.push(Decoration.inline(from, to, { class: token.className }));
    }
  }
}

function buildDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => pushBlockDecorations(decorations, pos, node));
  return DecorationSet.create(doc, decorations);
}

/**
 * Ranges of the resulting document that a transaction actually changed.
 * Positions from each step are mapped through the remaining steps so they
 * refer to the final document.
 */
export function changedRanges(tr: Transaction): Range[] {
  const ranges: Range[] = [];
  tr.steps.forEach((step, index) => {
    const remaining = tr.mapping.slice(index + 1);
    step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      const from = remaining.map(newStart, -1);
      const to = remaining.map(newEnd, 1);
      if (to > from) ranges.push({ from, to });
    });
  });
  return ranges;
}

const overlaps = (a: Range, b: Range) => a.from < b.to && a.to > b.from;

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
          apply: (tr, previous) => {
            if (!tr.docChanged) return previous;

            // #171: map the existing decorations instead of rebuilding them.
            // Only code blocks touched by this transaction are re-tokenized.
            const mapped = previous.map(tr.mapping, tr.doc);
            const changes = changedRanges(tr);
            // An attribute-only change (e.g. language) has no mapped range.
            if (changes.length === 0) return buildDecorations(tr.doc);

            const affected: Array<Range & { decorations: Decoration[] }> = [];
            tr.doc.descendants((node, pos) => {
              const range = { from: pos, to: pos + node.nodeSize };
              if (!changes.some((change) => overlaps(change, range))) return;
              const decorations: Decoration[] = [];
              pushBlockDecorations(decorations, pos, node);
              affected.push({ ...range, decorations });
            });
            if (affected.length === 0) return mapped;

            const stale = mapped
              .find()
              .filter((decoration) =>
                affected.some(
                  (range) => decoration.from >= range.from && decoration.to <= range.to
                )
              );
            const next = stale.length > 0 ? mapped.remove(stale) : mapped;
            return next.add(tr.doc, affected.flatMap((range) => range.decorations));
          },
        },
        props: {
          decorations: (state) => highlightKey.getState(state) ?? null,
        },
      }),
    ];
  },
});

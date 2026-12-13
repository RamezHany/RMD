import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { withAutoDirection } from "./bidi";
import { isTauriRuntime } from "./runtime";

/** Shared preview/Quick Look chunk size; keep in sync with the renderer limits. */
export const PREVIEW_CHUNK_LINES = 2000;

export interface HeadingItem {
  level: number;
  text: string;
  id: string;
  line: number;
}

export interface RenderedMarkdown {
  html: string;
  headings: HeadingItem[];
  word_count: number;
  line_count: number;
  truncated: boolean;
  total_lines: number;
  rendered_lines: number;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugifyHeading(text: string, seen: Map<string, number>): string {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/^-+|-+$/g, "") || "section";
  const count = (seen.get(base) ?? 0) + 1;
  seen.set(base, count);
  return count === 1 ? base : `${base}-${count - 1}`;
}

export function sanitizeImageSrc(rawSrc: string): string {
  const trimmed = rawSrc.trim();
  if (trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../") || trimmed.startsWith("data:image/")) {
    return trimmed;
  }
  // Zero-network rule: block unbundled remote URLs in browser preview fallback unless local asset
  return "";
}

function formatInline(raw: string): string {
  let out = escapeHtml(raw);
  // Images: ![alt](src)
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, src: string) => {
    const safeSrc = sanitizeImageSrc(src);
    if (!safeSrc) {
      return `<span class="badge-fallback">[${alt}]</span>`;
    }
    // `out` (and therefore `safeSrc`) is already HTML-escaped above.
    return `<img src="${safeSrc}" alt="${alt}" />`;
  });
  // Links: [label](href)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
    const cleanHref = href.trim();
    const allowed = cleanHref.startsWith("#") || cleanHref.startsWith("https://") || cleanHref.startsWith("http://");
    return allowed
      ? `<a href="${cleanHref}" rel="noopener noreferrer">${label}</a>`
      : label;
  });
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return out;
}

/**
 * Deterministic offline Markdown renderer used when running outside the Tauri desktop shell
 * (e.g. Vite browser preview). Inside Tauri, rendering runs in Rust via pulldown-cmark + ammonia.
 */
export function renderMarkdownOfflineFallback(source: string): RenderedMarkdown {
  const lines = source.split(/\r?\n/);
  const headings: HeadingItem[] = [];
  const seenSlugs = new Map<string, number>();
  const htmlParts: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const start = i;
    const line = lines[i];

    // Fenced code block (a closing fence must be at least as long as the opener)
    const fenceMatch = line.match(/^(`{3,})(\w[^`]*)?\s*$/);
    if (fenceMatch) {
      const fenceLength = fenceMatch[1].length;
      const info = fenceMatch[2] || "";
      const lang = info.trim().split(/\s+/)[0] || "";
      const closingFence = new RegExp("^`{" + fenceLength + ",}\\s*$");
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !closingFence.test(lines[i])) {
        codeLines.push(escapeHtml(lines[i]));
        i += 1;
      }
      // Only consume a closing fence when one was actually found.
      if (i < lines.length) i += 1;
      htmlParts.push(
        `<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ""}>${codeLines.join("\n")}</code></pre>`
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawText = headingMatch[2].trim();
      const id = slugifyHeading(rawText, seenSlugs);
      headings.push({ level, text: rawText, id, line: i + 1 });
      htmlParts.push(`<h${level} id="${escapeHtml(id)}">${formatInline(rawText)}</h${level}>`);
      i += 1;
      continue;
    }

    // Tables (header | separator | rows)
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(parseCells(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      htmlParts.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Blockquote
    if (line.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        quoteLines.push(formatInline(lines[i].replace(/^>\s?/, "")));
        i += 1;
      }
      htmlParts.push(`<blockquote><p>${quoteLines.join("<br/>")}</p></blockquote>`);
      continue;
    }

    // Unordered or task list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      let isTaskList = false;
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\s*[-*]\s+/, "");
        const taskMatch = body.match(/^\[(x|X|\s)\]\s+(.+)$/);
        if (taskMatch) {
          isTaskList = true;
          const checked = taskMatch[1].toLowerCase() === "x";
          const icon = checked
            ? `<span class="task-check">✓</span>`
            : `<span class="task-box"></span>`;
          items.push(`<li class="task-list-item">${icon}<span>${formatInline(taskMatch[2])}</span></li>`);
        } else {
          items.push(`<li>${formatInline(body)}</li>`);
        }
        i += 1;
      }
      htmlParts.push(`<ul${isTaskList ? ' class="contains-task-list"' : ""}>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${formatInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i += 1;
      }
      htmlParts.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    if (line.trim() === "---" || line.trim() === "***") {
      htmlParts.push("<hr />");
      i += 1;
      continue;
    }

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Paragraph — always consume the current line, even if it looks like a
    // block opener that the corresponding block parser did not recognize.
    const paraLines: string[] = [formatInline(lines[i])];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].match(/^(#{1,6}\s|```|>|\s*[-*]\s|\s*\d+\.\s|---$)/)
    ) {
      paraLines.push(formatInline(lines[i]));
      i += 1;
    }
    htmlParts.push(`<p>${paraLines.join(" ")}</p>`);

    // Defence in depth: no block may leave the cursor where it started.
    if (i === start) i += 1;
  }

  const wordCount = source.trim() ? source.trim().split(/\s+/).length : 0;
  return {
    html: htmlParts.join("\n"),
    headings,
    word_count: wordCount,
    line_count: lines.length,
    truncated: false,
    total_lines: lines.length,
    rendered_lines: lines.length,
  };
}

function documentBaseDir(path: string | undefined | null): string | null {
  if (!path || path.startsWith("sample://") || path.startsWith("untitled://")) {
    return null;
  }
  const unix = path.lastIndexOf("/");
  const win = path.lastIndexOf("\\");
  const idx = Math.max(unix, win);
  if (idx <= 0) return null;
  return path.slice(0, idx);
}

function rewriteLocalImageSources(html: string): string {
  return html.replace(/<img\b([^>]*?)\bsrc="([^"]+)"/gi, (full, attrs: string, src: string) => {
    const looksAbsolute =
      src.startsWith("/") ||
      /^[A-Za-z]:[\\/]/.test(src) ||
      src.startsWith("\\\\");
    if (!looksAbsolute || src.startsWith("asset:") || src.startsWith("http") || src.startsWith("data:")) {
      return full;
    }
    try {
      const converted = convertFileSrc(src);
      return `<img${attrs}src="${converted}"`;
    } catch {
      return full;
    }
  });
}

export async function renderMarkdown(
  source: string,
  documentPath?: string | null,
  maxLines?: number
): Promise<RenderedMarkdown> {
  if (isTauriRuntime()) {
    const rendered = await invoke<RenderedMarkdown>("render_markdown", {
      source,
      baseDir: documentBaseDir(documentPath),
      maxLines: maxLines ?? null,
    });
    return {
      ...rendered,
      html: withAutoDirection(rewriteLocalImageSources(rendered.html)),
    };
  }
  const fallback = renderMarkdownOfflineFallback(source);
  return { ...fallback, html: withAutoDirection(fallback.html) };
}

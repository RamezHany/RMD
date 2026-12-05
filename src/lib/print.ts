import { invoke } from "@tauri-apps/api/core";
import paperCss from "../styles/markdown-paper.css?raw";
import tokensCss from "../styles/tokens.css?raw";
import { escapeHtml } from "./markdown";
import { saveFileDialog, saveMarkdownFile } from "./files";
import { isTauriRuntime } from "./runtime";

const PRINT_ROOT_ID = "rmd-print-root";

/** Resolve the theme actually applied to the document (System may be either). */
export function effectivePreviewTheme(): "light" | "dark" {
  return document.documentElement.getAttribute("data-preview-theme") === "dark"
    ? "dark"
    : "light";
}

/** Self-contained HTML using the same theme tokens and paper styles as the app. */
export function buildStandaloneHtml(
  html: string,
  theme: "light" | "dark",
  title: string
): string {
  const safeTitle = escapeHtml(title || "RMD document");
  const styles = `${tokensCss}\n${paperCss}\nbody { margin: 0; background: var(--paper-bg); }\n.markdown-paper { width: auto; max-width: 980px; margin: 0 auto; box-shadow: none; border: none; }`;
  return `<!doctype html>
<html lang="en" data-preview-theme="${theme}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>${styles}</style>
</head>
<body>
<article class="markdown-paper markdown-paper--read">${html}</article>
</body>
</html>`;
}

function ensurePrintRoot(): HTMLElement {
  let root = document.getElementById(PRINT_ROOT_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = PRINT_ROOT_ID;
    document.body.appendChild(root);
  }
  return root;
}

/** Print the rendered document. The native dialog offers Save as PDF on Windows. */
export async function printDocument(html: string, theme: "light" | "dark"): Promise<void> {
  const root = ensurePrintRoot();
  root.innerHTML = `<article class="markdown-paper markdown-paper--read" data-preview-theme="${theme}">${html}</article>`;
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  if (isTauriRuntime()) {
    await invoke("print_document");
  } else {
    window.print();
  }
}

export async function exportHtml(
  html: string,
  theme: "light" | "dark",
  fileName: string
): Promise<void> {
  const suggested = fileName.replace(/\.(md|markdown)$/i, ".html") || "document.html";
  const chosen = await saveFileDialog(suggested, "html");
  if (!chosen) return;
  await saveMarkdownFile(chosen, buildStandaloneHtml(html, theme, fileName));
}

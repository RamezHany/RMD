// Generates the GitHub Pages changelog page from the repository CHANGELOG.md.
// Keep this dependency-free so it runs in CI with just Node installed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, "CHANGELOG.md"), "utf8");
const target = join(root, "docs", "changelog", "index.html");

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeHref(href) {
  return /^(https:\/\/|#)/.test(href) ? href : "#";
}

function inline(value) {
  let out = escapeHtml(value);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_all, text, href) => {
    return `<a href="${safeHref(href)}">${text}</a>`;
  });
  return out;
}

function slug(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

function renderMarkdown(markdown) {
  const output = [];
  let listOpen = false;
  const usedIds = new Set();
  const uniqueSlug = (heading) => {
    const base = slug(heading);
    let id = base;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    return id;
  };
  const closeList = () => {
    if (listOpen) {
      output.push("</ul>");
      listOpen = false;
    }
  };

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      closeList();
      const level = heading[1].length;
      output.push(`<h${level} id="${uniqueSlug(heading[2])}">${inline(heading[2])}</h${level}>`);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (!listOpen) {
        output.push("<ul>");
        listOpen = true;
      }
      output.push(`<li>${inline(line.replace(/^[-*]\s+/, ""))}</li>`);
      continue;
    }
    closeList();
    output.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  return output.join("\n");
}

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>RMD changelog</title>
  <meta name="description" content="Release notes for RMD, generated from CHANGELOG.md." />
  <link rel="canonical" href="https://ramezhany.github.io/RMD/changelog/" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="RMD" />
  <meta property="og:title" content="RMD changelog" />
  <meta property="og:description" content="Release notes for RMD, the fast, private Markdown editor and viewer for Windows and Linux." />
  <meta property="og:url" content="https://ramezhany.github.io/RMD/changelog/" />
  <meta property="og:image" content="https://ramezhany.github.io/RMD/assets/og-image.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="RMD — Markdown, designed." />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:site" content="@RamezHany" />
  <meta name="twitter:creator" content="@RamezHany" />
  <meta name="twitter:title" content="RMD changelog" />
  <meta name="twitter:description" content="Release notes for RMD, the fast, private Markdown editor and viewer for Windows and Linux." />
  <meta name="twitter:image" content="https://ramezhany.github.io/RMD/assets/og-image.png" />
  <link rel="icon" type="image/svg+xml" href="../assets/rmd-mark.svg" />
  <link rel="icon" type="image/png" sizes="32x32" href="../assets/icon-32.png" />
  <link rel="apple-touch-icon" href="../assets/apple-touch-icon.png" />
  <link rel="manifest" href="../site.webmanifest" />
  <link rel="stylesheet" href="../assets/styles.css" />
  <script src="../assets/app.js" defer></script>
</head>
<body>
  <header class="site-header">
    <div class="wrap">
      <a class="brand" href="../index.html" aria-label="RMD"><img class="brand-mark" src="../assets/rmd-mark.svg" alt="" width="152" height="40" /></a>
      <nav class="site-nav" aria-label="Main navigation">
        <a href="../index.html#features">Features</a>
        <a href="../docs/">Docs</a>
        <a class="active" href="index.html">Changelog</a>
      </nav>
      <a class="btn btn-secondary btn-sm header-sponsor" href="https://github.com/sponsors/RamezHany">
        <svg class="sponsor-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 14s-5.5-3.4-5.5-7.1C2.5 4.7 4 3.2 5.9 3.2c1.1 0 2 .5 2.6 1.4.6-.9 1.5-1.4 2.6-1.4 1.9 0 3.4 1.5 3.4 3.7C14.5 10.6 8 14 8 14Z"/></svg>
        Sponsor
      </a>
      <a class="btn btn-secondary btn-sm header-star" href="https://github.com/RamezHany/RMD">
        <svg class="star-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.75.75 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>
        Star on GitHub
      </a>
      <a class="btn btn-primary btn-sm" href="https://github.com/RamezHany/RMD/releases/latest">Download for Windows</a>
      <button class="nav-toggle" type="button" aria-label="Open navigation" aria-expanded="false">☰</button>
    </div>
  </header>

  <main class="wrap docs-content changelog-page">
${renderMarkdown(source)}
  </main>

  <footer class="site-footer">
    <div class="wrap">
      <nav aria-label="Footer navigation">
        <a href="../index.html">Home</a>
        <a href="../docs/">Documentation</a>
        <a href="https://github.com/RamezHany/RMD/releases">Releases</a>
      </nav>
      <small>RMD — by Ramez Hany (Syncode). Apache-2.0.</small>
    </div>
  </footer>
</body>
</html>
`;

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, page, "utf8");
console.log(`Generated ${target} from CHANGELOG.md`);

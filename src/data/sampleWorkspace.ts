export interface WorkspaceFileNode {
  id: string;
  name: string;
  path: string;
  displayPath: string;
  isDir?: boolean;
  children?: WorkspaceFileNode[];
  content?: string;
  updatedAgo?: string;
}

export const SAMPLE_WORKSPACE_FILES: WorkspaceFileNode[] = [
  {
    id: "readme",
    name: "README.md",
    path: "sample://projects/rmd/README.md",
    displayPath: "projects/rmd",
    updatedAgo: "2h",
    content: `# RMD

![build](/badges/build-passing.svg) ![license](/badges/license-apache-2.0.svg) ![rust](/badges/rust-tauri.svg)

A Markdown editor and viewer with taste — built for READMEs. Fast, small, and fully offline. Opens 1 MB files in under a second.

## Features

- [x] GitHub-faithful preview
- [x] Quick Look — press Space on any .md file
- [x] Code · Write · Split · Read modes
- [x] Opens 1 MB files in < 1 s

## Install

\`\`\`bash
cargo install rmd
# or open any Markdown file:
rmd README.md
\`\`\`

## Stack

| Layer | Choice |
|---|---|
| Shell | Tauri 2 (Rust) |
| Editor | CodeMirror 6 |
| Rendering | pulldown-cmark + ammonia |
| File watching | notify |

## Usage

Open a file, write on the left, watch the preview keep up. Edit the document itself in Write mode, or drop to the Markdown source in Code mode — both change the same file.

## Roadmap

- [x] Phase 0 — Tauri scaffold + \`rmd file.md\`
- [x] Phase 1 — GitHub-style viewer, TOC, themes
- [ ] Phase 2 — Split live preview, autosave (v0.1)
`,
  },
  {
    id: "changelog",
    name: "CHANGELOG.md",
    path: "sample://projects/rmd/CHANGELOG.md",
    displayPath: "projects/rmd",
    updatedAgo: "5h",
    content: `# Changelog

All notable changes to **RMD** are documented in this file.

## v0.1.0 — Pre-Alpha

- [x] First-run Setup wizard
- [x] Quick Look floating preview
- [x] Code, Write, Split, and Read editor modes
- [x] GitHub-faithful Markdown preview
- [x] Offline-only architecture (zero network calls)
`,
  },
  {
    id: "docs-dir",
    name: "docs",
    path: "sample://projects/rmd/docs",
    displayPath: "projects/rmd/docs",
    isDir: true,
    children: [
      {
        id: "guide",
        name: "guide.md",
        path: "sample://projects/rmd/docs/guide.md",
        displayPath: "projects/rmd/docs",
        updatedAgo: "1d",
        content: `# Using RMD

RMD is built around four focused modes so you never fight your editor.

## Editor Modes

- **Code** — Raw Markdown with syntax color, line numbers, and outline.
- **Write** — Clean document sheet with a formatting toolbar; edits save directly as Markdown.
- **Split** — Live GitHub-style preview beside CodeMirror 6.
- **Read** — Distraction-free viewer with reading progress and outline.

## Keyboard Shortcuts

| Action | Shortcut |
|---|---|
| Quick Look | Space |
| Switch to Split | Ctrl+Shift+V |
| Save file | Ctrl+S |
`,
      },
      {
        id: "spec",
        name: "spec.md",
        path: "sample://projects/rmd/docs/spec.md",
        displayPath: "projects/rmd/docs",
        updatedAgo: "3d",
        content: `# RMD — Product Spec

A cross-platform Markdown editor and viewer specialized in README files.

## Hard Rules

- Zero network calls — files never leave your machine.
- Opening a 1 MB Markdown file stays under 1 second.
- v0.1 ships as a pure editor and viewer with no AI assistant.
`,
      },
    ],
  },
];

export function flattenWorkspaceFiles(nodes: WorkspaceFileNode[]): WorkspaceFileNode[] {
  const flat: WorkspaceFileNode[] = [];
  for (const node of nodes) {
    if (node.isDir && node.children) {
      flat.push(...flattenWorkspaceFiles(node.children));
    } else if (!node.isDir) {
      flat.push(node);
    }
  }
  return flat;
}

use crate::asset_scope::AssetRootState;
use ammonia::Builder;
use pulldown_cmark::{
    html, BlockQuoteKind, CodeBlockKind, CowStr, Event, HeadingLevel, Options, Parser, Tag, TagEnd,
};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use syntect::html::{ClassStyle, ClassedHTMLGenerator};
use syntect::parsing::SyntaxSet;
use syntect::util::LinesWithEndings;

#[derive(Debug, Clone, Serialize)]
pub struct HeadingItem {
    pub level: u8,
    pub text: String,
    pub id: String,
    pub line: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct RenderedMarkdown {
    pub html: String,
    pub headings: Vec<HeadingItem>,
    pub word_count: usize,
    pub line_count: usize,
    /// True when the preview rendered only the first `rendered_lines` lines.
    pub truncated: bool,
    pub total_lines: usize,
    pub rendered_lines: usize,
}

fn syntax_set() -> &'static SyntaxSet {
    static SET: OnceLock<SyntaxSet> = OnceLock::new();
    SET.get_or_init(SyntaxSet::load_defaults_newlines)
}

/// Convert a heading text into a GitHub-style anchor slug.
fn slugify(text: &str, seen: &mut HashMap<String, usize>) -> String {
    let base: String = text
        .trim()
        .to_lowercase()
        .chars()
        .filter_map(|ch| {
            if ch.is_alphanumeric() {
                Some(ch)
            } else if ch == ' ' || ch == '-' || ch == '_' {
                Some('-')
            } else {
                None
            }
        })
        .collect();

    let normalized = base.trim_matches('-').to_string();
    let candidate = if normalized.is_empty() {
        "section".to_string()
    } else {
        normalized
    };

    let count = seen.entry(candidate.clone()).or_insert(0);
    *count += 1;
    if *count == 1 {
        candidate
    } else {
        format!("{}-{}", candidate, *count - 1)
    }
}

fn heading_level_num(level: HeadingLevel) -> u8 {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

fn alert_class(kind: BlockQuoteKind) -> &'static str {
    match kind {
        BlockQuoteKind::Note => "markdown-alert markdown-alert-note",
        BlockQuoteKind::Tip => "markdown-alert markdown-alert-tip",
        BlockQuoteKind::Important => "markdown-alert markdown-alert-important",
        BlockQuoteKind::Warning => "markdown-alert markdown-alert-warning",
        BlockQuoteKind::Caution => "markdown-alert markdown-alert-caution",
    }
}

/// Zero-network image policy. This mirrors `sanitizeImageSrc` in the browser
/// fallback (`src/lib/bridge.ts`): only local paths and inline `data:image/`
/// payloads may be rendered. Remote URLs (including protocol-relative ones) and
/// executable schemes are replaced with a local badge so a preview can never
/// fetch untrusted content or act as a tracking pixel.
fn is_blocked_image_src(src: &str) -> bool {
    let trimmed = src.trim();
    if trimmed.is_empty() || trimmed.starts_with("//") {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("data:") {
        return !lower.starts_with("data:image/");
    }
    // Tauri's local protocols cannot make a network request.
    if lower.starts_with("asset:") || lower.starts_with("blob:") {
        return false;
    }
    if let Some((scheme, _)) = lower.split_once(':') {
        // `C:\…` is a Windows drive path, not a URL scheme.
        if scheme.len() == 1 && scheme.bytes().all(|b| b.is_ascii_lowercase()) {
            return false;
        }
        return true;
    }
    false
}

/// `std::fs::canonicalize` returns `\\?\C:\...` on Windows. The asset protocol
/// cannot resolve that verbatim form, so convert it back to a normal path.
fn normalize_asset_path(value: &str) -> String {
    if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    if let Some(rest) = value.strip_prefix(r"\\?\") {
        return rest.to_string();
    }
    value.to_string()
}

#[allow(dead_code)] // kept for the asset-path tests
fn canonicalize_for_asset(path: &Path) -> PathBuf {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    PathBuf::from(normalize_asset_path(&canonical.to_string_lossy()))
}

/// UNC paths can trigger outbound SMB traffic on Windows, so they are never
/// exposed to the asset protocol. `\\?\UNC\` is the canonical form returned by
/// `std::fs::canonicalize` on Windows.
fn is_unc(src: &str) -> bool {
    let trimmed = src.trim_start();
    if trimmed.to_ascii_lowercase().starts_with(r"\\?\unc\") {
        return true;
    }
    // `\\?\C:\...` is a verbatim *local* path returned by canonicalize on
    // Windows, not a network share. Only bare `\\host\share` is UNC.
    if trimmed.starts_with(r"\\?\") {
        return false;
    }
    trimmed.starts_with(r"\\")
}

fn is_drive_absolute(src: &str) -> bool {
    let bytes = src.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

/// Resolve a local image source to an absolute path for Tauri's asset protocol.
/// Returns `None` when the source is remote, unsafe, or outside the runtime
/// asset roots, in which case the renderer must show the `[alt]` badge instead.
fn resolve_image_src(
    src: &str,
    base_dir: Option<&Path>,
    roots: &AssetRootState,
) -> Option<String> {
    let trimmed = src.trim();
    if is_blocked_image_src(trimmed) || is_unc(trimmed) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("data:image/") {
        return Some(trimmed.to_string());
    }
    // Raw asset:/blob: URLs from a document are not trusted.
    if lower.starts_with("asset:") || lower.starts_with("blob:") {
        return None;
    }
    let joined = if is_drive_absolute(trimmed) || Path::new(trimmed).is_absolute() {
        PathBuf::from(trimmed)
    } else {
        base_dir?.join(trimmed)
    };
    let canonical = joined.canonicalize().ok()?;
    if is_unc(&canonical.to_string_lossy()) || !roots.is_allowed(&canonical) {
        return None;
    }
    Some(PathBuf::from(normalize_asset_path(&canonical.to_string_lossy()))
        .to_string_lossy()
        .into_owned())
}

/// Validate a path coming from the frontend (Write mode) against the same
/// runtime roots. Returns `None` for anything that must not become an asset URL.
pub fn resolve_allowed_image_path(
    src: &str,
    base_dir: Option<&Path>,
    roots: &AssetRootState,
) -> Option<String> {
    resolve_image_src(src, base_dir, roots)
}

fn highlight_code(lang: &str, code: &str) -> String {
    let ss = syntax_set();
    let syntax = ss
        .find_syntax_by_token(lang)
        .or_else(|| ss.find_syntax_by_extension(lang))
        .unwrap_or_else(|| ss.find_syntax_plain_text());

    let mut generator =
        ClassedHTMLGenerator::new_with_class_style(syntax, ss, ClassStyle::Spaced);
    for line in LinesWithEndings::from(code) {
        let _ = generator.parse_html_for_line_which_includes_newline(line);
    }
    let body = generator.finalize();
    let lang_attr = if lang.is_empty() {
        String::new()
    } else {
        format!(" class=\"language-{}\"", html_escape_attr(lang))
    };
    format!("<pre class=\"codehilite\"><code{lang_attr}>{body}</code></pre>")
}

fn html_escape_attr(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn polish_task_lists(html: &str) -> String {
    let mut out = html.to_string();
    // TaskListMarker events already emit `.task-check` / `.task-box` spans; tag the
    // surrounding list items and lists for CSS.
    out = out.replace(
        "<li><span class=\"task-check\"",
        "<li class=\"task-list-item\"><span class=\"task-check\"",
    );
    out = out.replace(
        "<li><span class=\"task-box\"",
        "<li class=\"task-list-item\"><span class=\"task-box\"",
    );
    if out.contains("task-list-item") {
        out = out.replace(
            "<ul>\n<li class=\"task-list-item\"",
            "<ul class=\"contains-task-list\">\n<li class=\"task-list-item\"",
        );
        out = out.replace(
            "<ul><li class=\"task-list-item\"",
            "<ul class=\"contains-task-list\"><li class=\"task-list-item\"",
        );
    }
    out
}

const DIRECTION_TAGS: &[&str] = &[
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "table", "tr",
    "th", "td",
];

fn first_strong_is_rtl(text: &str) -> bool {
    for ch in text.chars() {
        let cp = ch as u32;
        if (0x0590..=0x08FF).contains(&cp)
            || (0xFB1D..=0xFDFF).contains(&cp)
            || (0xFE70..=0xFEFF).contains(&cp)
        {
            return true;
        }
        if ch.is_ascii_alphabetic() || ('\u{00C0}'..='\u{058F}').contains(&ch) {
            return false;
        }
    }
    false
}

fn html_text_is_rtl(fragment: &str) -> bool {
    let mut text = String::new();
    let mut in_tag = false;
    for ch in fragment.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => text.push(ch),
            _ => {}
        }
    }
    first_strong_is_rtl(&text)
}

/// Mark rendered blocks with their natural direction. `dir="auto"` lets the
/// browser apply the Unicode bidi algorithm to mixed Arabic/English content;
/// blockquotes also get an explicit RTL marker so CSS can move their bar.
/// pulldown-cmark emits `style="text-align: …"` on table cells, but the HTML
/// sanitizer strips `style`. Keep the safe alignment values as a data attribute
/// so the preview CSS can honour them.
fn preserve_table_alignment(html: &str) -> String {
    html.replace(" style=\"text-align: left\"", " data-align=\"left\"")
        .replace(" style=\"text-align: center\"", " data-align=\"center\"")
        .replace(" style=\"text-align: right\"", " data-align=\"right\"")
}

fn add_auto_direction(html: &str) -> String {
    let mut out = String::with_capacity(html.len() + 128);
    let mut i = 0;
    while let Some(open_rel) = html[i..].find('<') {
        let open = i + open_rel;
        out.push_str(&html[i..open]);
        let Some(close_rel) = html[open..].find('>') else {
            out.push_str(&html[open..]);
            return out;
        };
        let close = open + close_rel;
        let inner = &html[open + 1..close];
        let name_len = inner.bytes().take_while(|b| b.is_ascii_alphanumeric()).count();
        let name = &inner[..name_len];
        if !inner.starts_with('/') && DIRECTION_TAGS.contains(&name) && !inner.contains("dir=") {
            out.push('<');
            out.push_str(name);
            if name == "blockquote" {
                let after = &html[close + 1..];
                let rtl = after
                    .find("</blockquote>")
                    .map(|idx| html_text_is_rtl(&after[..idx]))
                    .unwrap_or(false);
                if rtl {
                    out.push_str(" dir=\"rtl\" data-rtl=\"true\"");
                } else {
                    out.push_str(" dir=\"auto\"");
                }
            } else {
                out.push_str(" dir=\"auto\"");
            }
            out.push_str(&inner[name_len..]);
            out.push('>');
        } else {
            out.push_str(&html[open..=close]);
        }
        i = close + 1;
    }
    out.push_str(&html[i..]);
    out
}

/// Render raw Markdown to sanitized GitHub-style HTML and extract TOC headings.
pub fn render_markdown_to_html(source: &str) -> RenderedMarkdown {
    render_markdown_to_html_with_base(source, None)
}

pub fn render_markdown_to_html_with_base(
    source: &str,
    base_dir: Option<&Path>,
) -> RenderedMarkdown {
    render_markdown_to_html_with_base_and_roots(source, base_dir, &AssetRootState::default())
}

/// Render with an explicit runtime asset allow-list. Used by the IPC command so
/// only directories registered when documents/workspaces opened can be read.
pub fn render_markdown_to_html_with_base_and_roots(
    source: &str,
    base_dir: Option<&Path>,
    roots: &AssetRootState,
) -> RenderedMarkdown {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_FOOTNOTES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    options.insert(Options::ENABLE_HEADING_ATTRIBUTES);
    options.insert(Options::ENABLE_GFM);

    let mut headings: Vec<HeadingItem> = Vec::new();
    let mut seen_slugs: HashMap<String, usize> = HashMap::new();
    let mut events: Vec<Event<'_>> = Vec::new();

    let mut heading_buf: Option<(HeadingLevel, usize, String, Vec<Event<'_>>)> = None;
    let mut code_buf: Option<(String, String)> = None;

    let parser = Parser::new_ext(source, options).into_offset_iter();
    // Incremental line tracking — avoid O(n²) rescans of `source` per heading.
    let mut current_line: usize = 1;
    let mut scanned: usize = 0;
    let mut blocked_image_depth = 0usize;

    for (event, range) in parser {
        // Rewrite images before the buffers below so the zero-network policy also
        // applies to images nested in headings.
        let event = match event {
            Event::Start(Tag::Image {
                link_type,
                dest_url,
                title,
                id,
            }) => match resolve_image_src(&dest_url, base_dir, roots) {
                Some(resolved) => Event::Start(Tag::Image {
                    link_type,
                    dest_url: CowStr::from(resolved),
                    title,
                    id,
                }),
                None => {
                    blocked_image_depth += 1;
                    Event::Html(CowStr::from(
                        "<span class=\"badge-fallback\">[".to_string(),
                    ))
                }
            },
            Event::End(TagEnd::Image) if blocked_image_depth > 0 => {
                blocked_image_depth -= 1;
                Event::Html(CowStr::from("]</span>".to_string()))
            }
            other => other,
        };

        if let Some((ref mut lang, ref mut body)) = code_buf {
            match event {
                Event::Text(text) | Event::Html(text) | Event::Code(text) => {
                    body.push_str(&text);
                    continue;
                }
                Event::End(TagEnd::CodeBlock) => {
                    let highlighted = highlight_code(lang, body);
                    events.push(Event::Html(CowStr::from(highlighted)));
                    code_buf = None;
                    continue;
                }
                _ => {}
            }
        }

        if let Some((level, line, ref mut text, ref mut buffered)) = heading_buf {
            match &event {
                Event::Text(t) | Event::Code(t) => {
                    text.push_str(t);
                    buffered.push(event);
                    continue;
                }
                Event::End(TagEnd::Heading(_)) => {
                    let id = slugify(text, &mut seen_slugs);
                    headings.push(HeadingItem {
                        level: heading_level_num(level),
                        text: text.trim().to_string(),
                        id: id.clone(),
                        line,
                    });
                    events.push(Event::Start(Tag::Heading {
                        level,
                        id: Some(CowStr::from(id)),
                        classes: Vec::new(),
                        attrs: Vec::new(),
                    }));
                    events.append(buffered);
                    events.push(event);
                    heading_buf = None;
                    continue;
                }
                _ => {
                    buffered.push(event);
                    continue;
                }
            }
        }

        match event {
            Event::Start(Tag::Heading { level, .. }) => {
                let bytes = source.as_bytes();
                while scanned < range.start {
                    if bytes.get(scanned) == Some(&b'\n') {
                        current_line += 1;
                    }
                    scanned += 1;
                }
                heading_buf = Some((level, current_line, String::new(), Vec::new()));
            }
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(lang))) => {
                code_buf = Some((lang.to_string(), String::new()));
            }
            Event::Start(Tag::CodeBlock(CodeBlockKind::Indented)) => {
                code_buf = Some((String::new(), String::new()));
            }
            Event::Start(Tag::BlockQuote(Some(kind))) => {
                let class = alert_class(kind);
                events.push(Event::Html(CowStr::from(format!(
                    "<blockquote class=\"{class}\">"
                ))));
            }
            Event::End(TagEnd::BlockQuote(_)) => {
                // Always close with standard tag; alert opens used raw HTML start.
                events.push(Event::Html(CowStr::from("</blockquote>".to_string())));
            }
            Event::TaskListMarker(checked) => {
                // Emit Figma-styled markers instead of native checkbox inputs.
                let marker = if checked {
                    "<span class=\"task-check\" aria-hidden=\"true\">✓</span> "
                } else {
                    "<span class=\"task-box\" aria-hidden=\"true\"></span> "
                };
                events.push(Event::Html(CowStr::from(marker.to_string())));
            }
            other => events.push(other),
        }
    }

    let mut raw_html = String::with_capacity(source.len().saturating_mul(2));
    html::push_html(&mut raw_html, events.into_iter());
    let raw_html = add_auto_direction(&polish_task_lists(&preserve_table_alignment(&raw_html)));

    let mut allowed_tags: HashSet<&str> = Builder::default().clone_tags();
    allowed_tags.extend([
        "input", "svg", "path", "rect", "g", "circle", "text", "span", "div", "pre",
    ]);

    let mut cleaner = Builder::default();
    cleaner
        .tags(allowed_tags)
        .add_generic_attributes(["id", "class", "dir", "data-rtl", "data-align"])
        .add_tag_attributes("input", ["type", "checked", "disabled"])
        .add_tag_attributes("code", ["class"])
        .add_tag_attributes("pre", ["class"])
        .add_tag_attributes("blockquote", ["class"])
        .add_tag_attributes("span", ["class", "aria-hidden"])
        .add_tag_attributes("a", ["href", "title", "target"])
        .add_tag_attributes("img", ["src", "alt", "title", "width", "height"])
        // A resolved Windows path (C:\notes\img.png) is parsed as a URL whose
        // scheme is a single drive letter. Without these, the sanitizer drops
        // the image src on Windows and local images never render.
        .add_url_schemes([
            "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p",
            "q", "r", "s", "t", "u", "v", "w", "x", "y", "z",
        ]);

    let html_out = cleaner.clean(&raw_html).to_string();
    let word_count = source.split_whitespace().count();
    let line_count = source.lines().count().max(1);

    RenderedMarkdown {
        html: html_out,
        headings,
        word_count,
        line_count,
        truncated: false,
        total_lines: line_count,
        rendered_lines: line_count,
    }
}

/// One megabyte of Markdown is already far more than a preview should parse;
/// this bounds a single enormous line as well as many ordinary lines.
pub const MAX_CHUNK_BYTES: usize = 1024 * 1024;

/// Bounded prefix of `source`, stopping on a UTF-8 boundary when the byte cap
/// cuts through a line. Returns the prefix and whether anything was left out.
fn bounded_chunk_prefix<'a>(source: &'a str, max_lines: usize, max_bytes: usize) -> (&'a str, bool) {
    let mut end = 0usize;
    for (index, line) in source.split_inclusive('\n').enumerate() {
        if index >= max_lines || end >= max_bytes {
            break;
        }
        if line.len() > max_bytes - end {
            let mut prefix = max_bytes - end;
            while prefix > 0 && !source.is_char_boundary(end + prefix) {
                prefix -= 1;
            }
            end += prefix;
            break;
        }
        end += line.len();
    }
    (&source[..end], end < source.len())
}

/// Render only the first `max_lines` lines and at most `MAX_CHUNK_BYTES` bytes.
/// Large files otherwise create tens of thousands of preview DOM nodes, which
/// costs seconds of layout and ~GB of memory.
pub fn render_markdown_chunk(
    source: &str,
    base_dir: Option<&Path>,
    max_lines: usize,
) -> RenderedMarkdown {
    render_markdown_chunk_with_roots(source, base_dir, max_lines, &AssetRootState::default())
}

pub fn render_markdown_chunk_with_roots(
    source: &str,
    base_dir: Option<&Path>,
    max_lines: usize,
    roots: &AssetRootState,
) -> RenderedMarkdown {
    let total_lines = source.lines().count().max(1);
    let (prefix, truncated) = bounded_chunk_prefix(source, max_lines, MAX_CHUNK_BYTES);
    if !truncated {
        return render_markdown_to_html_with_base_and_roots(source, base_dir, roots);
    }
    let mut rendered = render_markdown_to_html_with_base_and_roots(prefix, base_dir, roots);
    rendered.truncated = true;
    rendered.total_lines = total_lines;
    rendered.rendered_lines = prefix.lines().count();
    rendered
}

#[cfg(test)]
mod tests {
    use super::{
        canonicalize_for_asset, is_unc, normalize_asset_path, render_markdown_chunk,
        render_markdown_chunk_with_roots, render_markdown_to_html,
        render_markdown_to_html_with_base, render_markdown_to_html_with_base_and_roots,
        resolve_image_src, MAX_CHUNK_BYTES,
    };
    use crate::asset_scope::AssetRootState;
    use std::fs;
    use std::path::Path;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn extracts_heading_slugs_with_duplicate_suffixes() {
        let rendered = render_markdown_to_html(
            "# Hello World\n\n## Hello World\n\n### Hello World\n",
        );
        assert_eq!(rendered.headings.len(), 3);
        assert_eq!(rendered.headings[0].id, "hello-world");
        assert!(rendered.html.contains("id=\"hello-world\""));
        assert!(rendered.html.contains("id=\"hello-world-1\""));
        assert!(rendered.html.contains("id=\"hello-world-2\""));
    }

    #[test]
    fn renders_gfm_tables() {
        let rendered =
            render_markdown_to_html("| Name | Value |\n| --- | --- |\n| rmd | 1 |\n");
        assert!(rendered.html.contains("<table"));
        assert!(rendered.html.contains(">Name</th>"));
        assert!(rendered.html.contains(">rmd</td>"));
    }

    #[test]
    fn keeps_explicit_table_alignment_and_defaults_unaligned_to_start() {
        let aligned = render_markdown_to_html(
            "| Name | Value | State |\n| --- | ---: | :---: |\n| rmd | 1 | ok |\n",
        );
        assert!(aligned.html.contains("data-align=\"right\""), "{}", aligned.html);
        assert!(aligned.html.contains("data-align=\"center\""), "{}", aligned.html);
        let plain = render_markdown_to_html("| Name | Value |\n| --- | --- |\n| rmd | 1 |\n");
        assert!(!plain.html.contains("data-align"), "{}", plain.html);
    }

    #[test]
    fn renders_task_list_checkboxes() {
        let rendered = render_markdown_to_html("- [x] done\n- [ ] todo\n");
        assert!(rendered.html.contains("task-list-item"));
        assert!(rendered.html.contains("task-check"));
        assert!(rendered.html.contains("task-box"));
        assert!(!rendered.html.contains("javascript:"));
    }

    #[test]
    fn strips_scripts_and_javascript_urls() {
        let rendered = render_markdown_to_html(
            "<script>alert('xss')</script>\n\n[click](javascript:alert('xss'))\n\n<img src=x onerror=alert(1)>\n",
        );
        assert!(!rendered.html.contains("<script"));
        assert!(!rendered.html.contains("javascript:"));
        assert!(!rendered.html.contains("onerror"));
        assert!(!rendered.html.contains("alert("));
    }

    #[test]
    fn highlights_fenced_rust_code() {
        let rendered = render_markdown_to_html("```rust\nfn main() {}\n```\n");
        assert!(rendered.html.contains("codehilite") || rendered.html.contains("language-rust"));
        assert!(rendered.html.contains("<span") || rendered.html.contains("main"));
    }

    #[test]
    fn resolves_relative_images_against_base_dir() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rmd-img-{nanos}"));
        fs::create_dir_all(dir.join("assets")).unwrap();
        let img = dir.join("assets/badge.svg");
        fs::write(&img, "<svg xmlns='http://www.w3.org/2000/svg'></svg>").unwrap();
        let roots = AssetRootState::default();
        roots.roots.lock().unwrap().push(dir.canonicalize().unwrap());
        let rendered = render_markdown_to_html_with_base_and_roots(
            "![badge](./assets/badge.svg)\n",
            Some(&dir),
            &roots,
        );
        let abs = img.canonicalize().unwrap();
        assert!(rendered.html.contains("badge.svg"));
        assert!(!rendered.html.contains("src=\"./assets"));
        assert!(
            rendered.html.contains(&abs.to_string_lossy().to_string())
                || cfg!(windows),
            "resolved image should use an absolute path: {}",
            rendered.html
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn remote_http_and_https_images_are_never_loaded() {
        for src in [
            "http://example.com/pixel.png",
            "https://example.com/pixel.png",
            "HTTP://example.com/pixel.png",
            "//example.com/pixel.png",
        ] {
            let rendered = render_markdown_to_html_with_base(
                &format!("![tracker]({src})\n"),
                Some(Path::new("/tmp/rmd-remote-images")),
            );
            let lower = rendered.html.to_ascii_lowercase();
            assert!(
                !lower.contains("<img"),
                "remote image rendered for {src:?}: {}",
                rendered.html
            );
            assert!(
                !lower.contains("http://")
                    && !lower.contains("https://")
                    && !lower.contains("//example.com"),
                "remote URL leaked into preview for {src:?}: {}",
                rendered.html
            );
            assert!(
                rendered.html.contains("<span class=\"badge-fallback\">[tracker]</span>"),
                "blocked image should use the local fallback badge for {src:?}: {}",
                rendered.html
            );
        }
    }

    #[test]
    fn unsafe_image_sources_are_never_loaded() {
        for src in [
            "javascript:alert(1)",
            "data:text/html;base64,PHNjcmlwdD4=",
            "file://server/share/pixel.png",
            "ftp://example.com/pixel.png",
        ] {
            let rendered = render_markdown_to_html(&format!("![tracker]({src})\n"));
            assert!(
                !rendered.html.contains("<img"),
                "unsafe image rendered for {src:?}: {}",
                rendered.html
            );
            assert!(
                !rendered.html.contains(src),
                "unsafe URL leaked into preview for {src:?}: {}",
                rendered.html
            );
            assert!(
                rendered.html.contains("badge-fallback"),
                "unsafe image should use the local fallback badge for {src:?}: {}",
                rendered.html
            );
        }
    }

    #[test]
    fn blocked_images_in_headings_are_replaced_too() {
        let rendered = render_markdown_to_html("# ![tracker](https://example.com/pixel.png)\n");
        let lower = rendered.html.to_ascii_lowercase();
        assert!(!lower.contains("<img"), "{}", rendered.html);
        assert!(!lower.contains("https://"), "{}", rendered.html);
        assert!(lower.contains("badge-fallback"), "{}", rendered.html);
    }

    #[test]
    fn inline_data_images_are_local_and_other_data_urls_are_blocked() {
        let inline = "data:image/png;base64,iVBORw0KGgo=";
        let roots = AssetRootState::default();
        assert_eq!(resolve_image_src(inline, None, &roots).as_deref(), Some(inline));
        assert_eq!(
            resolve_image_src(" DATA:IMAGE/PNG;BASE64,AAAA ", None, &roots).as_deref(),
            Some("DATA:IMAGE/PNG;BASE64,AAAA")
        );
        assert_eq!(
            resolve_image_src("data:text/html;base64,PHNjcmlwdD4=", None, &roots),
            None
        );
        assert_eq!(resolve_image_src("javascript:alert(1)", None, &roots), None);
        assert_eq!(resolve_image_src("", None, &roots), None);
    }

    #[test]
    fn local_image_sources_still_resolve_inside_registered_roots() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rmd-img-policy-{nanos}"));
        fs::create_dir_all(dir.join("assets")).unwrap();
        let img = dir.join("assets/badge.svg");
        fs::write(&img, "<svg xmlns='http://www.w3.org/2000/svg'></svg>").unwrap();
        let expected = canonicalize_for_asset(&img).to_string_lossy().into_owned();

        let roots = AssetRootState::default();
        roots.roots.lock().unwrap().push(dir.canonicalize().unwrap());

        assert_eq!(
            resolve_image_src("./assets/badge.svg", Some(&dir), &roots).as_deref(),
            Some(expected.as_str())
        );
        assert_eq!(
            resolve_image_src("assets/badge.svg", Some(&dir), &roots).as_deref(),
            Some(expected.as_str())
        );
        assert_eq!(
            resolve_image_src(&expected, Some(&dir), &roots).as_deref(),
            Some(expected.as_str())
        );
        // Relative images that walk out of the root are rejected.
        assert_eq!(
            resolve_image_src("../outside.png", Some(&dir.join("assets")), &roots),
            None
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn absolute_paths_outside_roots_are_rejected() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rmd-img-outside-{nanos}"));
        let sibling = std::env::temp_dir().join(format!("rmd-img-outside-sibling-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(&sibling).unwrap();
        let outside = sibling.join("secret.png");
        fs::write(&outside, b"png").unwrap();

        let empty = AssetRootState::default();
        assert_eq!(resolve_image_src(r"C:\notes\img.png", None, &empty), None);
        assert_eq!(resolve_image_src("/etc/passwd", None, &empty), None);
        assert_eq!(resolve_image_src("asset://localhost/secret", None, &empty), None);
        assert_eq!(resolve_image_src("blob:secret", None, &empty), None);

        let roots = AssetRootState::default();
        roots.roots.lock().unwrap().push(dir.canonicalize().unwrap());
        assert_eq!(resolve_image_src(&outside.to_string_lossy(), None, &roots), None);
        assert_eq!(resolve_image_src("../sibling/secret.png", Some(&dir), &roots), None);

        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(sibling);
    }

    #[test]
    fn unc_paths_are_rejected() {
        assert!(is_unc(r"\\host\share\secret.png"));
        assert!(is_unc(r"\\?\UNC\server\share\img.png"));
        let empty = AssetRootState::default();
        assert_eq!(resolve_image_src(r"\\host\share\secret.png", None, &empty), None);
        assert_eq!(resolve_image_src(r"\\?\UNC\server\share\img.png", None, &empty), None);
    }

    #[test]
    fn hostile_images_render_as_badges() {
        let rendered = render_markdown_to_html_with_base_and_roots(
            "![x](C:\\Windows\\win.ini)\n\n![y](\\\\host\\share\\x.png)\n",
            None,
            &AssetRootState::default(),
        );
        assert!(rendered.html.contains("badge-fallback"));
        assert!(!rendered.html.contains("<img"));
    }

    #[test]
    fn chunk_renderer_uses_asset_roots() {
        let source = "![x](/etc/passwd)\n".repeat(20);
        let rendered = render_markdown_chunk_with_roots(
            &source,
            None,
            10,
            &AssetRootState::default(),
        );
        assert!(!rendered.html.contains("<img"));
        assert!(rendered.html.contains("badge-fallback"));
    }

    #[test]
    fn renders_large_files_in_chunks() {
        let source: String = (1..=100).map(|i| format!("Line {i}\n")).collect();
        let rendered = render_markdown_chunk(&source, None, 10);
        assert!(rendered.truncated);
        assert_eq!(rendered.total_lines, 100);
        assert_eq!(rendered.rendered_lines, 10);
        assert!(rendered.html.contains("Line 1"));
        assert!(!rendered.html.contains("Line 100"));
    }

    #[test]
    fn chunk_renderer_bounds_a_single_huge_line() {
        let source = "x".repeat(MAX_CHUNK_BYTES + 4096);
        let rendered = render_markdown_chunk(&source, None, 2000);
        assert!(rendered.truncated);
        assert_eq!(rendered.total_lines, 1);
        // A single 1 MB+ line must not produce an unbounded HTML payload.
        assert!(rendered.html.len() < MAX_CHUNK_BYTES * 2);
    }

    #[test]
    fn strips_windows_verbatim_path_prefixes() {
        assert_eq!(
            normalize_asset_path(r"\\?\C:\Users\Ramez\notes\img.png"),
            r"C:\Users\Ramez\notes\img.png"
        );
        assert_eq!(
            normalize_asset_path(r"\\?\UNC\server\share\img.png"),
            r"\\server\share\img.png"
        );
        assert_eq!(normalize_asset_path("/tmp/img.png"), "/tmp/img.png");
    }

    #[test]
    fn arabic_blocks_are_marked_rtl() {
        let rendered = render_markdown_to_html(
            "# مرحبا\n\nنص عربي مع Markdown و2026.\n\n- العنصر الأول\n\n| الاسم | القيمة |\n| --- | --- |\n| رمد | 1 |\n\n> اقتباس عربي\n",
        );
        assert!(rendered.html.contains("<p dir=\"auto\">"), "{}", rendered.html);
        assert!(rendered.html.contains("<ul dir=\"auto\">"), "{}", rendered.html);
        assert!(rendered.html.contains("<li dir=\"auto\">"), "{}", rendered.html);
        assert!(rendered.html.contains("<table dir=\"auto\">"), "{}", rendered.html);
        assert!(
            rendered.html.contains("data-rtl=\"true\""),
            "{}",
            rendered.html
        );
    }

    #[test]
    fn renders_gfm_alerts() {
        let rendered = render_markdown_to_html("> [!NOTE]\n> Be careful\n");
        assert!(rendered.html.contains("markdown-alert"));
        assert!(rendered.html.contains("markdown-alert-note") || rendered.html.contains("NOTE") || rendered.html.contains("Be careful"));
    }
}

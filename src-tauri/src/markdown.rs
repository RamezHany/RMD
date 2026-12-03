use ammonia::Builder;
use pulldown_cmark::{html, Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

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

/// Render raw Markdown to sanitized GitHub-style HTML and extract TOC headings.
/// TODO(issue): Add syntax highlighting (syntect/tree-sitter), relative image path resolution,
/// and benchmark 1 MB file opening (< 1 s target in docs/SPEC.md).
pub fn render_markdown_to_html(source: &str) -> RenderedMarkdown {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_FOOTNOTES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    options.insert(Options::ENABLE_HEADING_ATTRIBUTES);

    let mut headings: Vec<HeadingItem> = Vec::new();
    let mut seen_slugs: HashMap<String, usize> = HashMap::new();
    let mut in_heading: Option<(u8, usize, String)> = None;

    let parser = Parser::new_ext(source, options).into_offset_iter();
    let mut events: Vec<Event<'_>> = Vec::new();

    for (event, range) in parser {
        match &event {
            Event::Start(Tag::Heading { level, .. }) => {
                let line = source[..range.start].matches('\n').count() + 1;
                in_heading = Some((heading_level_num(*level), line, String::new()));
            }
            Event::Text(text) | Event::Code(text) if in_heading.is_some() => {
                if let Some((_, _, ref mut buf)) = in_heading {
                    buf.push_str(text);
                }
            }
            Event::End(TagEnd::Heading(_)) => {
                if let Some((lvl, line, text)) = in_heading.take() {
                    let id = slugify(&text, &mut seen_slugs);
                    headings.push(HeadingItem {
                        level: lvl,
                        text: text.trim().to_string(),
                        id,
                        line,
                    });
                }
            }
            _ => {}
        }
        events.push(event);
    }

    let mut raw_html = String::with_capacity(source.len().saturating_mul(2));
    html::push_html(&mut raw_html, events.into_iter());

    let mut allowed_tags: HashSet<&str> = Builder::default().clone_tags();
    allowed_tags.extend(["input", "svg", "path", "rect", "g", "circle", "text"]);

    let mut cleaner = Builder::default();
    cleaner
        .tags(allowed_tags)
        .add_generic_attributes(["id", "class"])
        .add_tag_attributes("input", ["type", "checked", "disabled"])
        .add_tag_attributes("code", ["class"])
        .add_tag_attributes("a", ["href", "title", "target"])
        .add_tag_attributes("img", ["src", "alt", "title", "width", "height"]);

    let html_out = cleaner.clean(&raw_html).to_string();
    let word_count = source.split_whitespace().count();
    let line_count = source.lines().count().max(1);

    RenderedMarkdown {
        html: html_out,
        headings,
        word_count,
        line_count,
    }
}

#[cfg(test)]
mod tests {
    use super::render_markdown_to_html;

    #[test]
    fn extracts_heading_slugs_with_duplicate_suffixes() {
        let rendered = render_markdown_to_html(
            "# Hello World\n\n## Hello World\n\n### Hello World\n",
        );
        assert_eq!(rendered.headings.len(), 3);
        assert_eq!(rendered.headings[0].level, 1);
        assert_eq!(rendered.headings[0].text, "Hello World");
        assert_eq!(rendered.headings[0].line, 1);
        assert_eq!(rendered.headings[0].id, "hello-world");
        assert_eq!(rendered.headings[1].level, 2);
        assert_eq!(rendered.headings[1].line, 3);
        assert_eq!(rendered.headings[1].id, "hello-world-1");
        assert_eq!(rendered.headings[2].level, 3);
        assert_eq!(rendered.headings[2].id, "hello-world-2");
    }

    #[test]
    fn renders_gfm_tables() {
        let rendered =
            render_markdown_to_html("| Name | Value |\n| --- | --- |\n| rmd | 1 |\n");
        assert!(rendered.html.contains("<table>"));
        assert!(rendered.html.contains("<th>Name</th>"));
        assert!(rendered.html.contains("<td>rmd</td>"));
    }

    #[test]
    fn renders_task_list_checkboxes() {
        let rendered = render_markdown_to_html("- [x] done\n- [ ] todo\n");
        assert!(rendered.html.contains("type=\"checkbox\""));
        assert!(rendered.html.contains("checked"));
        assert!(rendered.html.contains("disabled"));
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
}

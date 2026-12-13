import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  renderMarkdownOfflineFallback,
  sanitizeImageSrc,
} from "./markdown";

describe("escapeHtml", () => {
  it("encodes HTML-significant characters", () => {
    expect(escapeHtml(`A & B < C > D "q" 's'`)).toBe(
      `A &amp; B &lt; C &gt; D &quot;q&quot; 's'`
    );
  });

  it("leaves empty and plain text unchanged", () => {
    expect(escapeHtml("")).toBe("");
    expect(escapeHtml("plain text")).toBe("plain text");
  });
});

describe("sanitizeImageSrc", () => {
  it("allows trimmed local paths and embedded image data", () => {
    expect(sanitizeImageSrc("  /assets/logo.png  ")).toBe("/assets/logo.png");
    expect(sanitizeImageSrc("./images/a.png")).toBe("./images/a.png");
    expect(sanitizeImageSrc("../images/a.png")).toBe("../images/a.png");
    expect(sanitizeImageSrc("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "data:image/png;base64,iVBORw0KGgo="
    );
  });

  it("blocks unbundled remote URLs and non-image data URLs", () => {
    expect(sanitizeImageSrc("https://example.com/a.png")).toBe("");
    expect(sanitizeImageSrc("http://example.com/a.png")).toBe("");
    expect(sanitizeImageSrc("ftp://example.com/a.png")).toBe("");
    expect(sanitizeImageSrc("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizeImageSrc("javascript:alert(1)")).toBe("");
  });
});

describe("renderMarkdownOfflineFallback", () => {
  it("renders basic Markdown and records heading metadata", () => {
    const result = renderMarkdownOfflineFallback(
      [
        "# Hello World",
        "",
        "A **bold** and *italic* line.",
        "",
        "- first",
        "- second",
        "",
        "1. one",
        "2. two",
      ].join("\n")
    );

    expect(result.html).toBe(
      [
        '<h1 id="hello-world">Hello World</h1>',
        '<p>A <strong>bold</strong> and <em>italic</em> line.</p>',
        "<ul><li>first</li><li>second</li></ul>",
        "<ol><li>one</li><li>two</li></ol>",
      ].join("\n")
    );
    expect(result.headings).toEqual([
      { level: 1, text: "Hello World", id: "hello-world", line: 1 },
    ]);
    expect(result.word_count).toBe(16);
    expect(result.line_count).toBe(9);
    expect(result.total_lines).toBe(9);
    expect(result.rendered_lines).toBe(9);
    expect(result.truncated).toBe(false);
  });

  it("escapes raw HTML in paragraphs and fenced code", () => {
    const result = renderMarkdownOfflineFallback(
      ['Text <b>& "quoted"</b>', "", "```html", "<b>&</b>", "```"].join("\n")
    );

    expect(result.html).toContain(
      'Text &lt;b&gt;&amp; &quot;quoted&quot;&lt;/b&gt;'
    );
    expect(result.html).toContain(
      '<pre><code class="language-html">&lt;b&gt;&amp;&lt;/b&gt;</code></pre>'
    );
    expect(result.html).not.toContain("<b>");
  });

  it("keeps local images and replaces remote images with a fallback badge", () => {
    const result = renderMarkdownOfflineFallback(
      [
        "![Local](./a.png)",
        "![Absolute](/a.png)",
        "![Inline](data:image/png;base64,AAA)",
        "![Remote](https://example.com/a.png)",
        "![Remote2](http://example.com/b.png)",
      ].join(" ")
    );

    expect(result.html).toBe(
      "<p>" +
        '<img src="./a.png" alt="Local" /> ' +
        '<img src="/a.png" alt="Absolute" /> ' +
        '<img src="data:image/png;base64,AAA" alt="Inline" /> ' +
        '<span class="badge-fallback">[Remote]</span> ' +
        '<span class="badge-fallback">[Remote2]</span>' +
        "</p>"
    );
  });

  it("allows safe links and drops unsupported link targets", () => {
    const result = renderMarkdownOfflineFallback(
      "[docs](https://example.com) [jump](#top) [bad](javascript:alert)"
    );

    expect(result.html).toBe(
      "<p>" +
        '<a href="https://example.com" rel="noopener noreferrer">docs</a> ' +
        '<a href="#top" rel="noopener noreferrer">jump</a> ' +
        "bad" +
        "</p>"
    );
  });

  it("escapes link query strings exactly once (#206)", () => {
    const result = renderMarkdownOfflineFallback("[x](https://a.test/?a=1&b=2)");
    expect(result.html).toContain('<a href="https://a.test/?a=1&amp;b=2"');
    expect(result.html).not.toContain("&amp;amp;");
  });

  it("deduplicates heading slugs", () => {
    const result = renderMarkdownOfflineFallback("# Same\n\n# Same");

    expect(result.headings.map((heading) => heading.id)).toEqual([
      "same",
      "same-1",
    ]);
    expect(result.html).toBe(
      '<h1 id="same">Same</h1>\n<h1 id="same-1">Same</h1>'
    );
  });

  it("uses the first info-string token as the language", () => {
    const result = renderMarkdownOfflineFallback(
      ["```rust title", "fn main() {}", "```"].join("\n")
    );

    expect(result.html).toContain(
      '<pre><code class="language-rust">fn main() {}</code></pre>'
    );
  });

  it("renders four-backtick fences containing three-backtick lines", () => {
    const result = renderMarkdownOfflineFallback(
      ["````", "```", "fn main() {}", "```", "````"].join("\n")
    );

    expect(result.html).toContain(
      "<pre><code>```\nfn main() {}\n```</code></pre>"
    );
    expect(result.html).not.toContain("<p>");
  });

  it("returns promptly for an unterminated widened fence", () => {
    const result = renderMarkdownOfflineFallback(
      ["````rust", "code", "```"].join("\n")
    );

    expect(result.html).toContain(
      '<pre><code class="language-rust">code\n```</code></pre>'
    );
  });

  it("does not hang on a fence-shaped line rejected by the fence regex", () => {
    const result = renderMarkdownOfflineFallback(
      ["``` rust", "plain text"].join("\n")
    );

    expect(result.html).toBe("<p>``` rust plain text</p>");
  });
});

const BLOCK_TAGS =
  "p|h[1-6]|ul|ol|li|blockquote|table|thead|tbody|tr|th|td|pre";

/**
 * Give every rendered block its own base direction. Mixed Arabic/English text
 * then follows the Unicode bidi algorithm per paragraph or list item instead
 * of inheriting one direction for the whole document. Tags that already carry
 * a direction (for example an RTL blockquote from the Rust renderer) are left
 * alone.
 */
export function withAutoDirection(html: string): string {
  return html.replace(
    new RegExp(`<(${BLOCK_TAGS})\\b([^>]*)>`, "gi"),
    (match, tag: string, attrs: string) =>
      /\bdir\s*=/i.test(attrs) ? match : `<${tag}${attrs} dir="auto">`
  );
}

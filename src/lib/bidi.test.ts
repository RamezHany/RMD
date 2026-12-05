import { describe, expect, it } from "vitest";
import { withAutoDirection } from "./bidi";

describe("withAutoDirection", () => {
  it("adds dir=auto to rendered blocks without an explicit direction", () => {
    expect(withAutoDirection("<p>Hello</p><ul><li>One</li></ul>")).toBe(
      '<p dir="auto">Hello</p><ul dir="auto"><li dir="auto">One</li></ul>'
    );
  });

  it("preserves existing directions and ignores inline tags", () => {
    expect(
      withAutoDirection(
        '<p dir="rtl">مرحبا</p><blockquote dir="auto">quoted</blockquote><span>plain</span>'
      )
    ).toBe(
      '<p dir="rtl">مرحبا</p><blockquote dir="auto">quoted</blockquote><span>plain</span>'
    );
  });
});

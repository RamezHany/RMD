import { describe, expect, it } from "vitest";
import { isMarkdownFileName } from "./files";

describe("isMarkdownFileName (#244)", () => {
  it("accepts Markdown extensions regardless of case", () => {
    expect(isMarkdownFileName("README.md")).toBe(true);
    expect(isMarkdownFileName("notes.MARKDOWN")).toBe(true);
    expect(isMarkdownFileName("a.b.md")).toBe(true);
  });

  it("rejects non-Markdown files", () => {
    expect(isMarkdownFileName("photo.png")).toBe(false);
    expect(isMarkdownFileName("notes.md.txt")).toBe(false);
    expect(isMarkdownFileName("Makefile")).toBe(false);
  });
});

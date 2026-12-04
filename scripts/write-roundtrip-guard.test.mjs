import test from "node:test";
import assert from "node:assert/strict";
import { preferOriginalWhenRoundTripUnchanged } from "../src/lib/writeEditor/roundTripGuard.js";

test("keeps the original markdown when serializer returns the baseline rewrite", () => {
  const source = "| A | B |\n|---|---|\n| 1 | 2 |\n\n![img](./img.png)\n\n## Long body\n";
  const serializerBaseline = "| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![img](./img.png)## Long body\n";
  const next = preferOriginalWhenRoundTripUnchanged(
    serializerBaseline,
    serializerBaseline,
    source
  );
  assert.equal(next, source);
});

test("keeps user edits when serializer output differs from baseline", () => {
  const source = "## Title\n\nBody\n";
  const serializerBaseline = "## Title\n\nBody\n";
  const edited = "## Title\n\nBody changed\n";
  const next = preferOriginalWhenRoundTripUnchanged(edited, serializerBaseline, source);
  assert.equal(next, edited);
});

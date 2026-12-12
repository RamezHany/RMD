import { describe, expect, it } from "vitest";
import type { Transaction } from "@tiptap/pm/state";
import { Mapping, StepMap } from "@tiptap/pm/transform";
import { changedRanges } from "./highlight";

// changedRanges() only observes `steps` and `mapping`, so a minimal object is
// enough. Real StepMap/Mapping keep the position arithmetic faithful.
function transaction(maps: StepMap[]): Transaction {
  return {
    steps: maps.map((map) => ({ getMap: () => map })),
    mapping: new Mapping(maps),
  } as unknown as Transaction;
}

describe("changedRanges (#171)", () => {
  it("reports the changed region in final-document coordinates", () => {
    // Insert three characters at position 10.
    const tr = transaction([new StepMap([10, 0, 3])]);
    expect(changedRanges(tr)).toEqual([{ from: 10, to: 13 }]);
  });

  it("maps earlier changes through later steps", () => {
    // First step inserts 5 chars at 25; second inserts 3 chars at 20 (in the
    // document after step one). The first change must shift to 28..33.
    const tr = transaction([new StepMap([25, 0, 5]), new StepMap([20, 0, 3])]);
    expect(changedRanges(tr)).toEqual([
      { from: 28, to: 33 },
      { from: 20, to: 23 },
    ]);
  });

  it("ignores empty maps from attribute-only changes", () => {
    expect(changedRanges(transaction([new StepMap([])]))).toEqual([]);
  });
});

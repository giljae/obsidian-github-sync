import { describe, it, expect } from "vitest";
import { diffLines } from "../../src/util/conflict-diff";

describe("diffLines", () => {
  it("marks unchanged, removed and added lines", () => {
    const d = diffLines("a\nb\nc\n", "a\nx\nc\n");
    expect(d).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "added", text: "x" },
      { kind: "same", text: "c" },
    ]);
  });
  it("handles empty sides", () => {
    expect(diffLines("", "")).toEqual([]);
    expect(diffLines("only\n", "")).toEqual([{ kind: "removed", text: "only" }]);
  });
});

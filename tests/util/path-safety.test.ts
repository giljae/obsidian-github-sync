import { describe, it, expect } from "vitest";
import { findUnsafePaths } from "../../src/util/path-safety";

it("flags case-only collisions", () => {
  const kinds = findUnsafePaths(["Note.md", "note.md"]).map((u) => u.kind);
  expect(kinds).toContain("case-collision");
});
it("flags Windows-invalid names", () => {
  expect(findUnsafePaths(["a:b.md"])[0].kind).toBe("windows-invalid");
  expect(findUnsafePaths(["CON.md"])[0].kind).toBe("windows-invalid");
  expect(findUnsafePaths(["trailing. "])[0].kind).toBe("windows-invalid");
});
it("flags non-NFC names and passes clean paths", () => {
  const nfd = "cafe\u0301.md"; // e + combining acute
  expect(findUnsafePaths([nfd])[0].kind).toBe("non-nfc");
  expect(findUnsafePaths(["notes/ok.md"])).toEqual([]);
});

import { describe, it, expect } from "vitest";
import { planAdoption } from "../../src/util/adopt";

describe("planAdoption", () => {
  it("clones when the vault only has files the repository lacks", () => {
    expect(
      planAdoption({ remote: new Map([["a.md", "r1"]]), local: new Map(), truncated: false })
    ).toEqual({ action: "clone" });
  });

  it("clones when a shared path holds identical content", () => {
    expect(
      planAdoption({
        remote: new Map([["a.md", "same"]]),
        local: new Map([["a.md", "same"]]),
        truncated: false,
      })
    ).toEqual({ action: "clone" });
  });

  it("blocks with the path when a shared path holds different content", () => {
    expect(
      planAdoption({
        remote: new Map([["a.md", "remote-oid"]]),
        local: new Map([["a.md", "local-oid"]]),
        truncated: false,
      })
    ).toEqual({ action: "block", reason: "collisions", paths: ["a.md"] });
  });

  it("lists every colliding path in sorted order", () => {
    expect(
      planAdoption({
        remote: new Map([["b.md", "r"], ["a.md", "r"], ["safe.md", "same"]]),
        local: new Map([["b.md", "l"], ["a.md", "l"], ["safe.md", "same"]]),
        truncated: false,
      })
    ).toEqual({ action: "block", reason: "collisions", paths: ["a.md", "b.md"] });
  });

  it("blocks as unverifiable when GitHub truncated the listing", () => {
    expect(
      planAdoption({
        remote: new Map([["a.md", "r"]]),
        local: new Map([["a.md", "r"]]),
        truncated: true,
      })
    ).toEqual({ action: "block", reason: "unverifiable" });
  });
});

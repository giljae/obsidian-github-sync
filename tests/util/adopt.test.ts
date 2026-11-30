import { describe, it, expect } from "vitest";
import { planAdoption, adoptableRemotePaths, caseCollisions } from "../../src/util/adopt";

describe("planAdoption", () => {
  it("clones when the vault only has files the repository lacks", () => {
    expect(planAdoption({ remote: new Map([["a.md", "r1"]]), local: new Map() })).toEqual({
      action: "clone",
    });
  });

  it("clones when a shared path holds identical content", () => {
    expect(
      planAdoption({
        remote: new Map([["a.md", "same"]]),
        local: new Map([["a.md", "same"]]),
      })
    ).toEqual({ action: "clone" });
  });

  it("blocks with the path when a shared path holds different content", () => {
    expect(
      planAdoption({
        remote: new Map([["a.md", "remote-oid"]]),
        local: new Map([["a.md", "local-oid"]]),
      })
    ).toEqual({ action: "block", paths: ["a.md"] });
  });

  it("lists every colliding path in sorted order", () => {
    expect(
      planAdoption({
        remote: new Map([
          ["b.md", "r"],
          ["a.md", "r"],
          ["safe.md", "same"],
        ]),
        local: new Map([
          ["b.md", "l"],
          ["a.md", "l"],
          ["safe.md", "same"],
        ]),
      })
    ).toEqual({ action: "block", paths: ["a.md", "b.md"] });
  });

  it("does not block on a path only the vault has", () => {
    expect(
      planAdoption({
        remote: new Map([["a.md", "r"]]),
        local: new Map([["환영합니다.md", "l"]]),
      })
    ).toEqual({ action: "clone" });
  });
});

describe("adoptableRemotePaths", () => {
  const remote = new Map([
    ["a.md", "1"],
    ["notes/b.md", "2"],
    [".obsidian/app.json", "3"],
    [".obsidian/plugins/x/data.json", "4"],
  ]);
  const excluded = [".obsidian", ".obsidian/*", ".obsidian/plugins/x/data.json"];

  it("returns the remote files this vault will actually sync", () => {
    expect(adoptableRemotePaths(remote, excluded)).toEqual(["a.md", "notes/b.md"]);
  });

  it("treats OS junk in the repository as excluded too", () => {
    const withJunk = new Map([
      ["a.md", "1"],
      [".DS_Store", "2"],
      ["notes/.DS_Store", "3"],
    ]);
    expect(adoptableRemotePaths(withJunk, [".DS_Store", "*/.DS_Store"])).toEqual(["a.md"]);
  });

  it("returns nothing when every remote file is excluded", () => {
    expect(adoptableRemotePaths(new Map([["workspace.json", "1"]]), ["workspace.json"])).toEqual(
      []
    );
  });
});

describe("caseCollisions", () => {
  it("finds a path that differs only by letter case", () => {
    // Two names that are different on GitHub but one file on macOS/Windows/iOS.
    expect(
      caseCollisions(["Notes/Todo.md", "notes/todo.md"], ["notes/todo.md"])
    ).toEqual([{ remote: "Notes/Todo.md", local: "notes/todo.md" }]);
  });

  it("finds a case-only clash even when the content matches", () => {
    expect(caseCollisions(["a.md"], ["A.md"])).toEqual([{ remote: "a.md", local: "A.md" }]);
  });

  it("ignores exact matches", () => {
    expect(caseCollisions(["notes/todo.md"], ["notes/todo.md"])).toEqual([]);
  });

  it("ignores unrelated paths", () => {
    expect(caseCollisions(["a.md", "b.md"], ["c.md"])).toEqual([]);
  });
});

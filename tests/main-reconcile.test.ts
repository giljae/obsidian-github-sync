import { describe, it, expect } from "vitest";
import { collectSyncableFiles } from "../src/main";
import { defaultExcludePatterns } from "../src/util/exclude";

describe("collectSyncableFiles", () => {
  it("drops excluded paths", () => {
    const out = collectSyncableFiles(
      ["notes/a.md", ".obsidian/app.json", ".git/config"],
      defaultExcludePatterns(".obsidian", false)
    );
    expect(out).toEqual(["notes/a.md"]);
  });

  it("keeps user patterns alongside the defaults", () => {
    const out = collectSyncableFiles(
      ["notes/a.md", "Private/secret.md"],
      [...defaultExcludePatterns(".obsidian", false), "Private/*"]
    );
    expect(out).toEqual(["notes/a.md"]);
  });
});

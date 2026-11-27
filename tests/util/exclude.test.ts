import { describe, it, expect } from "vitest";
import { isExcluded, defaultExcludePatterns } from "../../src/util/exclude";

describe("exclusions", () => {
  it("excludes the whole config dir by default", () => {
    const p = defaultExcludePatterns(".obsidian", false);
    expect(isExcluded(".obsidian/app.json", p)).toBe(true);
    expect(isExcluded("notes/a.md", p)).toBe(false);
  });
  it("keeps config but drops volatile files when opted in", () => {
    const p = defaultExcludePatterns(".obsidian", true);
    expect(isExcluded(".obsidian/app.json", p)).toBe(false);
    expect(isExcluded(".obsidian/plugins/obsidian-github-sync/data.json", p)).toBe(true);
  });
  it("always excludes .git and OS junk", () => {
    const p = defaultExcludePatterns(".obsidian", false);
    expect(isExcluded(".git/config", p)).toBe(true);
    expect(isExcluded("sub/.DS_Store", p)).toBe(true);
    expect(isExcluded("Thumbs.db", p)).toBe(true);
  });
});

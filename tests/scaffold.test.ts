import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { CLIENT_ID, DEFAULT_BRANCH, PLUGIN_ID } from "../src/constants";

describe("scaffold", () => {
  it("exposes build-injected constants", () => {
    expect(PLUGIN_ID).toBe("obsidian-github-sync");
    expect(DEFAULT_BRANCH).toBe("main");
    expect(typeof CLIENT_ID).toBe("string");
  });
  it("imports the buffer shim before anything else in main.ts", () => {
    const src = readFileSync("src/main.ts", "utf8");
    const firstImport = src.split("\n").find((l) => l.startsWith("import"));
    expect(firstImport).toContain("buffer-shim");
  });
});

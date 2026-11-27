import { describe, it, expect } from "vitest";
import { vaultNameToRepoName } from "../../src/util/repo-name";

describe("vaultNameToRepoName", () => {
  it("prefixes obsidian- and slugifies", () => {
    expect(vaultNameToRepoName("My Notes")).toBe("obsidian-my-notes");
    expect(vaultNameToRepoName("Work/Vault 2")).toBe("obsidian-work-vault-2");
  });
  it("collapses runs and trims dashes", () => {
    expect(vaultNameToRepoName("  __Hello--World__ ")).toBe("obsidian-hello-world");
  });
  it("falls back when the name has no alphanumerics", () => {
    expect(vaultNameToRepoName("***")).toBe("obsidian-vault");
  });
  it("does not double the obsidian prefix", () => {
    expect(vaultNameToRepoName("obsidian-sync-test")).toBe("obsidian-sync-test");
    expect(vaultNameToRepoName("Obsidian Vault")).toBe("obsidian-vault");
    expect(vaultNameToRepoName("obsidian")).toBe("obsidian-vault");
  });
});

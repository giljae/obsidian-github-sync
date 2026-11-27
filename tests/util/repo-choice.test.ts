import { describe, it, expect } from "vitest";
import { selectionForCreate, selectionForExisting } from "../../src/util/repo-choice";

describe("repo choice mapping", () => {
  it("maps a created repo to the user account on main", () => {
    expect(selectionForCreate("me", "obsidian-notes")).toEqual({
      repoOwner: "me", repoName: "obsidian-notes", branch: "main",
    });
  });

  it("prefers the repo default branch, then the picker branch, then main", () => {
    expect(selectionForExisting("org", "shared", "master", "main").branch).toBe("master");
    expect(selectionForExisting("org", "shared", undefined, "develop").branch).toBe("develop");
    expect(selectionForExisting("org", "shared", undefined, "").branch).toBe("main");
  });
});

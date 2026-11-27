import { describe, it, expect } from "vitest";
import { repositoryRow } from "../../src/ui/repo-row";

describe("repositoryRow", () => {
  it("prompts for a repo when none is chosen", () => {
    expect(repositoryRow({ repoOwner: "", repoName: "", branch: "main" })).toEqual({
      description: "No repository selected yet.",
      buttonLabel: "Select repository",
    });
  });

  it("shows the repo and a change action when one is chosen", () => {
    expect(repositoryRow({ repoOwner: "me", repoName: "notes", branch: "main" })).toEqual({
      description: "github.com/me/notes (branch: main)",
      buttonLabel: "Change repository",
    });
  });
});

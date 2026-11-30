import { describe, it, expect } from "vitest";
import { repositoryRow } from "../../src/ui/repo-row";

describe("repositoryRow", () => {
  it("offers the two ways to get a repository when none is chosen", () => {
    expect(repositoryRow({ repoOwner: "", repoName: "", branch: "main" })).toEqual({
      description: "No repository selected yet. Reuse one you already have, or create a new one.",
      actions: [
        { label: "Use an existing repository", view: "existing" },
        { label: "Create a new repository", view: "create" },
      ],
    });
  });

  it("shows the repo and a change action when one is chosen", () => {
    expect(repositoryRow({ repoOwner: "me", repoName: "notes", branch: "main" })).toEqual({
      description: "github.com/me/notes (branch: main)",
      actions: [{ label: "Change repository", view: "existing" }],
    });
  });
});

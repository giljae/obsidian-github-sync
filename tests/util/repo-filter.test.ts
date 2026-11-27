import { describe, it, expect } from "vitest";
import { toRepoItems, filterRepoItems } from "../../src/util/repo-filter";

const raw = [
  { full_name: "me/a-notes", owner: { login: "me" }, name: "a-notes", private: true, default_branch: "main", updated_at: "2024-01-01T00:00:00Z", permissions: { push: true } },
  { full_name: "org/shared", owner: { login: "org" }, name: "shared", private: false, default_branch: "master", updated_at: "2024-05-01T00:00:00Z", permissions: { push: true } },
  { full_name: "me/readonly", owner: { login: "me" }, name: "readonly", private: true, default_branch: "main", updated_at: "2024-03-01T00:00:00Z", permissions: { push: false } },
];

describe("repo list", () => {
  it("keeps pushable repos, newest first", () => {
    expect(toRepoItems(raw as any).map((r) => r.fullName)).toEqual(["org/shared", "me/a-notes"]);
  });
  it("filters case-insensitively on full name", () => {
    const items = toRepoItems(raw as any);
    expect(filterRepoItems(items, "A-NOTES").map((r) => r.fullName)).toEqual(["me/a-notes"]);
    expect(filterRepoItems(items, "").length).toBe(2);
  });
});

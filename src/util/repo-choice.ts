export interface RepoSelection {
  repoOwner: string;
  repoName: string;
  branch: string;
}

/** A freshly created repo lives under the authenticated user, on main. */
export function selectionForCreate(username: string, name: string): RepoSelection {
  return { repoOwner: username, repoName: name, branch: "main" };
}

/** Prefer the repo's default branch, then the picker's, then main. */
export function selectionForExisting(
  owner: string,
  name: string,
  defaultBranch: string | undefined,
  fallbackBranch: string
): RepoSelection {
  return { repoOwner: owner, repoName: name, branch: defaultBranch || fallbackBranch || "main" };
}

import type { GitHubRepo } from "../types";

export interface RepoItem {
  fullName: string;
  owner: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  updatedAt: string;
}

/** Keep only repos the user can push to, newest first. */
export function toRepoItems(repos: GitHubRepo[]): RepoItem[] {
  return repos
    .filter((repo) => repo.permissions?.push === true)
    .map((repo) => ({
      fullName: repo.full_name,
      owner: repo.owner.login,
      name: repo.name,
      private: repo.private,
      defaultBranch: repo.default_branch,
      updatedAt: repo.updated_at,
    }))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export function filterRepoItems(items: RepoItem[], query: string): RepoItem[] {
  const q = query.trim().toLowerCase();
  if (q === "") return items;
  return items.filter((item) => item.fullName.toLowerCase().includes(q));
}

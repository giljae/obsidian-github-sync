import { httpRequest } from "../http";
import { GITHUB_API_BASE } from "../constants";
import type { GitHubRepo, GitHubUser } from "../types";
import { withTransientRetry } from "../util/network";

interface RequestOptions {
  method?: string;
  body?: object;
}

function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
  };
}

async function ghFetch<T>(path: string, token: string, options: RequestOptions = {}): Promise<T> {
  let response;
  try {
    response = await httpRequest({
      url: `${GITHUB_API_BASE}${path}`,
      method: options.method ?? "GET",
      headers: authHeaders(token),
      body: options.body ? JSON.stringify(options.body) : undefined,
      throw: false,
    });
  } catch (err) {
    throw err;
  }

  if (response.status >= 400) {
    const err = response.json as { message?: string } | undefined;
    throw new Error(`GitHub API error ${response.status}: ${err?.message ?? "unknown"}`);
  }

  return response.json as T;
}

export async function getAuthenticatedUser(token: string): Promise<GitHubUser> {
  return withTransientRetry(() => ghFetch<GitHubUser>("/user", token));
}

/** Lightweight reachability check for settings diagnostics (no auth). */
export async function probeGitHubHosts(): Promise<{ githubCom: boolean; apiGithubCom: boolean }> {
  const probe = async (url: string): Promise<boolean> => {
    try {
      const response = await httpRequest({ url, method: "GET", throw: false });
      return response.status > 0 && response.status < 500;
    } catch {
      return false;
    }
  };
  const [githubCom, apiGithubCom] = await Promise.all([
    probe("https://github.com"),
    probe("https://api.github.com"),
  ]);
  return { githubCom, apiGithubCom };
}

/** Look up a single repo. Returns null when it does not exist (404). */
export async function getRepo(
  token: string,
  owner: string,
  name: string
): Promise<GitHubRepo | null> {
  const response = await httpRequest({
    url: `${GITHUB_API_BASE}/repos/${owner}/${name}`,
    method: "GET",
    headers: authHeaders(token),
    throw: false,
  });
  if (response.status === 404) return null;
  if (response.status >= 400) throw new Error(`GitHub API error ${response.status}`);
  return response.json as GitHubRepo;
}

export async function repoExists(token: string, owner: string, name: string): Promise<boolean> {
  return (await getRepo(token, owner, name)) !== null;
}

/** Create a new private repo under the authenticated user. */
export async function createRepo(
  token: string,
  name: string,
  description: string
): Promise<GitHubRepo> {
  return ghFetch<GitHubRepo>("/user/repos", token, {
    method: "POST",
    body: { name, description, private: true, auto_init: false },
  });
}

/** List repos the user can push to, newest first, paginating until a short page. */
export async function listRepos(
  token: string,
  opts: { page?: number } = {}
): Promise<GitHubRepo[]> {
  const perPage = 100;
  const all: GitHubRepo[] = [];
  let page = opts.page ?? 1;

  for (;;) {
    const repos = await ghFetch<GitHubRepo[]>(
      `/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=${perPage}&page=${page}`,
      token
    );
    all.push(...repos);
    if (repos.length < perPage || page >= 50) break;
    page += 1;
  }

  return all;
}

interface GitRefResponse {
  object: { sha: string; type: string };
}

interface GitTreeNode {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
}

interface GitTreeResponse {
  sha: string;
  tree: GitTreeNode[];
  truncated?: boolean;
}

/** Every file in a branch, by path, with its blob OID. */
export interface RepoTree {
  files: Map<string, string>;
  /** GitHub capped the listing, so a path may be missing from `files`. */
  truncated: boolean;
}

/**
 * The repository's files on one branch, as path → blob OID. Directories and
 * submodule entries are dropped: only blobs can collide with a vault file.
 */
export async function listRepoFiles(
  token: string,
  owner: string,
  name: string,
  branch: string
): Promise<RepoTree> {
  // Branch names may contain `/`, `#` or `%`; the ref endpoint takes one segment.
  const ref = await ghFetch<GitRefResponse>(
    `/repos/${owner}/${name}/git/ref/heads/${encodeURIComponent(branch)}`,
    token
  );
  const tree = await ghFetch<GitTreeResponse>(
    `/repos/${owner}/${name}/git/trees/${ref.object.sha}?recursive=1`,
    token
  );

  const files = new Map<string, string>();
  for (const node of tree.tree ?? []) {
    if (node.type === "blob") files.set(node.path, node.sha);
  }
  return { files, truncated: tree.truncated === true };
}

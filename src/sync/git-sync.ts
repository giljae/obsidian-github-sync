import * as git from "isomorphic-git";
import type { PromiseFsClient, HttpClient, GitHttpRequest, GitHttpResponse } from "isomorphic-git";
import { requestUrl } from "obsidian";
import type { DataAdapter } from "obsidian";
import { createFsAdapter } from "./fs-adapter";
import { GIT_AUTHOR_EMAIL, GIT_AUTHOR_NAME } from "../constants";

export type FsLike = PromiseFsClient;
export type { HttpClient };

export interface GitSyncOptions {
  adapter: DataAdapter;
  vaultPath: string;
  token: string;
  username: string;
  repoName: string;
  branch?: string;
  fs?: FsLike;
  http?: HttpClient;
  remoteUrl?: string;
}

/** isomorphic-git http client built on Obsidian's requestUrl (CORS- and mobile-safe). */
const requestUrlHttp: HttpClient = {
  async request({ url, method, headers, body }: GitHttpRequest): Promise<GitHttpResponse> {
    let bodyBuffer: ArrayBuffer | undefined;
    if (body) {
      const chunks: Uint8Array[] = [];
      for await (const chunk of body) chunks.push(chunk);
      const total = chunks.reduce((n, c) => n + c.length, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      bodyBuffer = merged.buffer;
    }

    const response = await requestUrl({
      url,
      method: method ?? "GET",
      headers,
      body: bodyBuffer,
      throw: false,
    });
    const arrayBuffer = response.arrayBuffer;
    async function* responseBody() {
      yield new Uint8Array(arrayBuffer);
    }
    return {
      url,
      method: method ?? "GET",
      statusCode: response.status,
      statusMessage: "OK",
      headers: response.headers,
      body: responseBody(),
    };
  },
};

export function errCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

export class GitSync {
  private fs: FsLike;
  private http: HttpClient;
  private dir: string;
  private token: string;
  private username: string;
  private branch: string;
  private remoteUrl: string;

  constructor(opts: GitSyncOptions) {
    this.dir = opts.vaultPath;
    this.fs = opts.fs ?? (createFsAdapter(opts.adapter, opts.vaultPath) as FsLike);
    this.http = opts.http ?? requestUrlHttp;
    this.token = opts.token;
    this.username = opts.username;
    this.branch = opts.branch ?? "main";
    this.remoteUrl =
      opts.remoteUrl ?? `https://github.com/${opts.username}/${opts.repoName}.git`;
  }

  /** Base options shared by all git operations. */
  private gitOpts() {
    return {
      fs: this.fs,
      http: this.http,
      dir: this.dir,
      author: { name: GIT_AUTHOR_NAME, email: GIT_AUTHOR_EMAIL },
    };
  }

  /** Options for network operations: supply url + credentials explicitly. */
  private netOpts() {
    const token = this.token;
    const username = this.username;
    return {
      ...this.gitOpts(),
      url: this.remoteUrl,
      onAuth: () => ({ username, password: token }),
      onAuthFailure: () => {
        throw new Error(
          "GitHub authentication failed. Please reconnect your account in settings."
        );
      },
    };
  }

  /** True once .git exists and HEAD resolves (a commit has been made). */
  async isInitialized(): Promise<boolean> {
    try {
      await git.resolveRef({ fs: this.fs, dir: this.dir, ref: "HEAD" });
      return true;
    } catch {
      return false;
    }
  }

  /** True once the working branch ref exists. */
  async hasLocalBranch(): Promise<boolean> {
    try {
      await git.resolveRef({ fs: this.fs, dir: this.dir, ref: this.branch });
      return true;
    } catch {
      return false;
    }
  }

  /** True if a path exists in the working tree. */
  private async pathExists(relPath: string): Promise<boolean> {
    try {
      await this.fs.promises.stat(`${this.dir}/${relPath}`);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Clone the remote into the working directory. Returns false when the remote
   * has no commits (the caller then seeds it with initAndPush).
   */
  async clone(): Promise<boolean> {
    const info = await git.getRemoteInfo({
      http: this.http,
      url: this.remoteUrl,
      onAuth: () => ({ username: this.username, password: this.token }),
    });
    const heads = (info.refs as { heads?: Record<string, string> } | undefined)?.heads;
    if (!heads?.[this.branch]) return false;

    await git.clone({ ...this.netOpts(), singleBranch: true, ref: this.branch });
    return this.hasLocalBranch();
  }

  /**
   * First-time setup: init locally if needed, commit the vault, set the remote
   * and push. Idempotent, so a retry after a partial failure is safe.
   */
  async initAndPush(files: string[]): Promise<void> {
    if (!(await this.isInitialized())) {
      await git.init({ fs: this.fs, dir: this.dir, defaultBranch: this.branch });
    }

    for (const file of files) {
      try {
        await git.add({ fs: this.fs, dir: this.dir, filepath: file });
      } catch {
        /* skip un-stageable files */
      }
    }

    if (!(await this.hasLocalBranch())) {
      await git.commit({ ...this.gitOpts(), message: "sync: initial vault snapshot" });
    } else {
      const matrix = await git.statusMatrix({ fs: this.fs, dir: this.dir });
      const dirty = matrix.some(([, h, w, s]) => h !== 1 || w !== 1 || s !== 1);
      if (dirty) {
        await git.commit({ ...this.gitOpts(), message: "sync: initial vault snapshot" });
      }
    }

    try {
      await git.deleteRemote({ fs: this.fs, dir: this.dir, remote: "origin" });
    } catch {
      /* did not exist */
    }
    await git.addRemote({
      fs: this.fs,
      dir: this.dir,
      remote: "origin",
      url: this.remoteUrl,
    });

    await git.push({ ...this.netOpts(), ref: this.branch, force: false });
  }
}

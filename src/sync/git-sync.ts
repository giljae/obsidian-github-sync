import * as git from "isomorphic-git";
import type { PromiseFsClient, HttpClient, GitHttpRequest, GitHttpResponse } from "isomorphic-git";
import { requestUrl } from "obsidian";
import type { DataAdapter } from "obsidian";
import { createFsAdapter } from "./fs-adapter";
import { GIT_AUTHOR_EMAIL, GIT_AUTHOR_NAME, GIT_DIR } from "../constants";
import { findUnsafePaths, type UnsafePath } from "../util/path-safety";
import type { ConflictFile, SyncResult } from "../types";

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
  /** Called with paths that cannot sync across platforms (skipped, not fatal). */
  onSkip?: (unsafe: UnsafePath[]) => void;
}

/** Persisted while a merge has conflicts the user has not resolved yet. */
interface MergeState {
  theirs: string;
  paths: string[];
}

function errCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

export function errCodeOf(err: unknown): string | undefined {
  return errCode(err);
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

export class GitSync {
  private fs: FsLike;
  private http: HttpClient;
  private dir: string;
  private token: string;
  private username: string;
  private branch: string;
  private remoteUrl: string;
  private onSkip?: (unsafe: UnsafePath[]) => void;

  constructor(opts: GitSyncOptions) {
    this.dir = opts.vaultPath;
    this.fs = opts.fs ?? (createFsAdapter(opts.adapter, opts.vaultPath) as FsLike);
    this.http = opts.http ?? requestUrlHttp;
    this.token = opts.token;
    this.username = opts.username;
    this.branch = opts.branch ?? "main";
    this.remoteUrl =
      opts.remoteUrl ?? `https://github.com/${opts.username}/${opts.repoName}.git`;
    this.onSkip = opts.onSkip;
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

  // ── Status ────────────────────────────────────────────────────────────────

  async isInitialized(): Promise<boolean> {
    try {
      await git.resolveRef({ fs: this.fs, dir: this.dir, ref: "HEAD" });
      return true;
    } catch {
      return false;
    }
  }

  async hasLocalBranch(): Promise<boolean> {
    try {
      await git.resolveRef({ fs: this.fs, dir: this.dir, ref: this.branch });
      return true;
    } catch {
      return false;
    }
  }

  /** True when the remote already has the working branch (used to detect empties). */
  async hasRemoteBranch(): Promise<boolean> {
    const info = await git.getRemoteInfo({
      http: this.http,
      url: this.remoteUrl,
      onAuth: () => ({ username: this.username, password: this.token }),
    });
    const heads = (info.refs as { heads?: Record<string, string> } | undefined)?.heads;
    return Boolean(heads?.[this.branch]);
  }

  private async pathExists(relPath: string): Promise<boolean> {
    try {
      await this.fs.promises.stat(`${this.dir}/${relPath}`);
      return true;
    } catch {
      return false;
    }
  }

  // ── Setup ─────────────────────────────────────────────────────────────────

  async clone(): Promise<boolean> {
    if (!(await this.hasRemoteBranch())) return false;

    await git.clone({ ...this.netOpts(), singleBranch: true, ref: this.branch });
    return this.hasLocalBranch();
  }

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

  // ── Pending-merge state (survives restarts) ────────────────────────────────

  private get mergeStatePath(): string {
    return `${this.dir}/${GIT_DIR}/MERGE_STATE.json`;
  }

  private async readMergeState(): Promise<MergeState | null> {
    try {
      const raw = (await this.fs.promises.readFile(this.mergeStatePath, {
        encoding: "utf8",
      })) as string;
      return JSON.parse(raw) as MergeState;
    } catch {
      return null;
    }
  }

  private async writeMergeState(state: MergeState | null): Promise<void> {
    if (state) {
      await this.fs.promises.writeFile(this.mergeStatePath, JSON.stringify(state));
    } else {
      await this.fs.promises.unlink(this.mergeStatePath);
    }
  }

  private async readBlobText(oid: string, filepath: string): Promise<string> {
    try {
      const { blob } = await git.readBlob({ fs: this.fs, dir: this.dir, oid, filepath });
      return new TextDecoder().decode(blob);
    } catch {
      return "";
    }
  }

  private async buildConflicts(state: MergeState): Promise<ConflictFile[]> {
    const ours = await git.resolveRef({ fs: this.fs, dir: this.dir, ref: this.branch });
    const out: ConflictFile[] = [];
    for (const path of state.paths) {
      out.push({
        path,
        ours: await this.readBlobText(ours, path),
        theirs: await this.readBlobText(state.theirs, path),
      });
    }
    return out;
  }

  // ── Staging ────────────────────────────────────────────────────────────────

  private async stageChanges(changed: string[]): Promise<void> {
    const unsafe = findUnsafePaths(changed);
    const skip = new Set(unsafe.map((u) => u.path));
    if (unsafe.length > 0 && this.onSkip) this.onSkip(unsafe);

    for (const file of changed) {
      if (skip.has(file)) continue;
      if (await this.pathExists(file)) {
        try {
          await git.add({ fs: this.fs, dir: this.dir, filepath: file });
        } catch {
          /* skip un-stageable files */
        }
      } else {
        try {
          await git.remove({ fs: this.fs, dir: this.dir, filepath: file });
        } catch {
          /* not tracked */
        }
      }
    }

    let tracked: string[] = [];
    try {
      tracked = await git.listFiles({ fs: this.fs, dir: this.dir });
    } catch {
      /* unborn branch / empty index */
    }
    for (const file of tracked) {
      if (!(await this.pathExists(file))) {
        try {
          await git.remove({ fs: this.fs, dir: this.dir, filepath: file });
        } catch {
          /* ignore */
        }
      }
    }
  }

  private async commitIfDirty(changed: string[]): Promise<void> {
    let hasDirty: boolean;
    try {
      const matrix = await git.statusMatrix({ fs: this.fs, dir: this.dir });
      hasDirty = matrix.some(([, h, w, s]) => h !== 1 || w !== 1 || s !== 1);
    } catch {
      hasDirty = changed.length > 0;
    }
    if (hasDirty) {
      const now = new Date().toISOString().replace("T", " ").slice(0, 19);
      await git.commit({ ...this.gitOpts(), message: `sync: ${now}` });
    }
  }

  // ── Merge ──────────────────────────────────────────────────────────────────

  /** Fetch the remote branch tip, or null when the remote has no commits. */
  private async fetchRemote(): Promise<string | null> {
    const info = await git.getRemoteInfo({
      http: this.http,
      url: this.remoteUrl,
      onAuth: () => ({ username: this.username, password: this.token }),
    });
    const heads = (info.refs as { heads?: Record<string, string> } | undefined)?.heads;
    if (!heads?.[this.branch]) return null;

    const res = await git.fetch({
      ...this.netOpts(),
      ref: this.branch,
      singleBranch: true,
    });
    return (
      res.fetchHead ??
      (await git.resolveRef({
        fs: this.fs,
        dir: this.dir,
        ref: `refs/remotes/origin/${this.branch}`,
      }))
    );
  }

  private async integrateRemote(remoteOid: string): Promise<ConflictFile[]> {
    const localHead = await git.resolveRef({ fs: this.fs, dir: this.dir, ref: this.branch });
    if (remoteOid === localHead) return [];

    const mergeOpts = {
      fs: this.fs,
      dir: this.dir,
      ours: this.branch,
      theirs: remoteOid,
      author: { name: GIT_AUTHOR_NAME, email: GIT_AUTHOR_EMAIL },
      message: "sync: merge remote changes",
      fastForwardOnly: false,
    };

    let result: { alreadyMerged?: boolean };
    try {
      result = await git.merge(mergeOpts);
    } catch (err) {
      if (errCode(err) !== "MergeConflictError") throw err;
      return this.beginConflictedMerge(remoteOid, mergeOpts);
    }

    if (!result.alreadyMerged) {
      await git.checkout({ fs: this.fs, dir: this.dir, ref: this.branch });
    }
    return [];
  }

  private async beginConflictedMerge(
    remoteOid: string,
    mergeOpts: Parameters<typeof git.merge>[0]
  ): Promise<ConflictFile[]> {
    let paths: string[] = [];
    try {
      await git.merge({ ...mergeOpts, abortOnConflict: false });
    } catch (err) {
      if (errCode(err) !== "MergeConflictError") throw err;
      paths = (err as { data: { filepaths: string[] } }).data.filepaths;
    }
    const state: MergeState = { theirs: remoteOid, paths };
    await this.writeMergeState(state);
    return this.buildConflicts(state);
  }

  /** Commit the resolved merge with both parents so the push fast-forwards. */
  private async finalizeMerge(state: MergeState): Promise<void> {
    const ours = await git.resolveRef({ fs: this.fs, dir: this.dir, ref: this.branch });
    const known = new Set<string>([
      ...(await git.listFiles({ fs: this.fs, dir: this.dir, ref: ours })),
      ...(await git.listFiles({ fs: this.fs, dir: this.dir, ref: state.theirs })),
    ]);
    for (const file of known) {
      if (await this.pathExists(file)) {
        await git.add({ fs: this.fs, dir: this.dir, filepath: file });
      } else {
        try {
          await git.remove({ fs: this.fs, dir: this.dir, filepath: file });
        } catch {
          /* ignore */
        }
      }
    }
    await git.commit({
      ...this.gitOpts(),
      message: "sync: merge remote changes",
      parent: [ours, state.theirs],
    });
    await this.writeMergeState(null);
  }

  private async push(): Promise<void> {
    await git.push({ ...this.netOpts(), ref: this.branch });
  }

  /** Fetch → merge → push, retrying on push rejection (another device pushed). */
  private async fetchMergePush(): Promise<ConflictFile[]> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const remoteOid = await this.fetchRemote();
      if (remoteOid && (await this.hasLocalBranch())) {
        const conflicts = await this.integrateRemote(remoteOid);
        if (conflicts.length > 0) return conflicts;
      }

      if (!(await this.hasLocalBranch())) return [];

      try {
        await this.push();
        return [];
      } catch (err) {
        const rejected = errCode(err) === "PushRejectedError";
        if (!rejected || attempt === maxAttempts) throw err;
      }
    }
    return [];
  }

  // ── Public sync API ─────────────────────────────────────────────────────────

  async sync(changed: string[]): Promise<SyncResult> {
    try {
      const pending = await this.readMergeState();
      if (pending) {
        return { success: false, conflictFiles: await this.buildConflicts(pending) };
      }

      await this.stageChanges(changed);
      await this.commitIfDirty(changed);

      const conflicts = await this.fetchMergePush();
      if (conflicts.length > 0) {
        return { success: false, conflictFiles: conflicts };
      }

      return { success: true, conflictFiles: [] };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return { success: false, conflictFiles: [], error: message };
    }
  }

  async pull(): Promise<ConflictFile[]> {
    if (!(await this.hasLocalBranch())) return [];

    const pending = await this.readMergeState();
    if (pending) return this.buildConflicts(pending);

    const remoteOid = await this.fetchRemote();
    if (!remoteOid) return [];

    return this.integrateRemote(remoteOid);
  }

  /**
   * Record the user's decision for one conflicted file. When the last file is
   * resolved the merge is committed and pushed. Returns remaining conflicts.
   */
  async resolveConflict(filepath: string, resolvedContent: string): Promise<number> {
    const state = await this.readMergeState();
    if (!state) return 0;

    await this.fs.promises.writeFile(`${this.dir}/${filepath}`, resolvedContent);
    await git.add({ fs: this.fs, dir: this.dir, filepath });

    state.paths = state.paths.filter((p) => p !== filepath);
    if (state.paths.length > 0) {
      await this.writeMergeState(state);
      return state.paths.length;
    }

    await this.finalizeMerge(state);
    await this.push();
    return 0;
  }
}

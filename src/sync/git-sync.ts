import * as git from "isomorphic-git";
import type { DataAdapter } from "obsidian";
import { createFsAdapter } from "./fs-adapter";
import { createRequestUrlClient } from "./git-http";
import { MergeStore, type MergeState } from "./merge-store";
import { GIT_AUTHOR_EMAIL, GIT_AUTHOR_NAME } from "../constants";
import { findUnsafePaths, type UnsafePath } from "../util/path-safety";
import type { ConflictFile, SyncResult } from "../types";
import type { FsLike, HttpClient } from "./types";

export type { FsLike, HttpClient };

const AUTHOR = { name: GIT_AUTHOR_NAME, email: GIT_AUTHOR_EMAIL };
const MAX_PUSH_ATTEMPTS = 3;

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

function errCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

/**
 * File paths a checkout refused to overwrite, or null for any other error.
 * `git clone` throws this when the vault holds different content at a path the
 * repository also has — the one case adoption must not push through.
 */
export function checkoutConflictPaths(err: unknown): string[] | null {
  if (errCode(err) !== "CheckoutConflictError") return null;
  const paths = (err as { data?: { filepaths?: string[] } }).data?.filepaths;
  return Array.isArray(paths) ? paths : [];
}

function timestamp(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

/**
 * Owns every git operation for one vault ↔ repo pair. Public entry points are
 * `clone`, `initAndPush`, `sync`, `pull` and `resolveConflict`; all of them run
 * against the same working tree and are meant to be serialised by the caller.
 */
export class GitSync {
  private readonly fs: FsLike;
  private readonly http: HttpClient;
  private readonly dir: string;
  private readonly token: string;
  private readonly username: string;
  private readonly ref: string;
  private readonly remoteUrl: string;
  private readonly onSkip?: (unsafe: UnsafePath[]) => void;
  private readonly mergeState: MergeStore;

  constructor(opts: GitSyncOptions) {
    this.dir = opts.vaultPath;
    this.fs = opts.fs ?? createFsAdapter(opts.adapter, opts.vaultPath);
    this.http = opts.http ?? createRequestUrlClient();
    this.token = opts.token;
    this.username = opts.username;
    this.ref = opts.branch ?? "main";
    this.remoteUrl =
      opts.remoteUrl ?? `https://github.com/${opts.username}/${opts.repoName}.git`;
    this.onSkip = opts.onSkip;
    this.mergeState = new MergeStore(this.fs, this.dir);
  }

  // ── Option sets ─────────────────────────────────────────────────────────────

  private local() {
    return { fs: this.fs, http: this.http, dir: this.dir, author: AUTHOR };
  }

  private remote() {
    const username = this.username;
    const token = this.token;
    return {
      ...this.local(),
      url: this.remoteUrl,
      onAuth: () => ({ username, password: token }),
      onAuthFailure: () => {
        throw new Error(
          "GitHub authentication failed. Please reconnect your account in settings."
        );
      },
    };
  }

  // ── Status ──────────────────────────────────────────────────────────────────

  private async refResolves(ref: string): Promise<boolean> {
    try {
      await git.resolveRef({ fs: this.fs, dir: this.dir, ref });
      return true;
    } catch {
      return false;
    }
  }

  isInitialized(): Promise<boolean> {
    return this.refResolves("HEAD");
  }

  hasLocalBranch(): Promise<boolean> {
    return this.refResolves(this.ref);
  }

  async hasRemoteBranch(): Promise<boolean> {
    return Boolean((await this.remoteHeads())[this.ref]);
  }

  /** The branch tip on the remote, or null when the branch does not exist. */
  async remoteCommit(): Promise<string | null> {
    return (await this.remoteHeads())[this.ref] ?? null;
  }

  /** Whether this checkout already holds the given commit. */
  async hasCommitObject(oid: string): Promise<boolean> {
    try {
      await git.readCommit({ fs: this.fs, dir: this.dir, oid });
      return true;
    } catch {
      return false;
    }
  }

  private async remoteHeads(): Promise<Record<string, string>> {
    const info = await git.getRemoteInfo({
      http: this.http,
      url: this.remoteUrl,
      onAuth: () => ({ username: this.username, password: this.token }),
    });
    return (info.refs as { heads?: Record<string, string> } | undefined)?.heads ?? {};
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await this.fs.promises.stat(`${this.dir}/${path}`);
      return true;
    } catch {
      return false;
    }
  }

  /** true = dirty, false = clean, null = no usable index yet. */
  private async dirtyState(): Promise<boolean | null> {
    try {
      const matrix = await git.statusMatrix({ fs: this.fs, dir: this.dir });
      return matrix.some(([, head, work, stage]) => head !== 1 || work !== 1 || stage !== 1);
    } catch {
      return null;
    }
  }

  // ── Setup ───────────────────────────────────────────────────────────────────

  async clone(): Promise<boolean> {
    if (!(await this.hasRemoteBranch())) return false;
    await git.clone({ ...this.remote(), singleBranch: true, ref: this.ref });
    return this.hasLocalBranch();
  }

  /**
   * Blob OIDs for the given vault paths, in git's own hashing, so they can be
   * compared with the repository's tree listing. Unreadable paths are skipped:
   * a file that cannot be read simply is not compared.
   */
  async localFileHashes(paths: string[]): Promise<Map<string, string>> {
    const hashes = new Map<string, string>();
    for (const path of paths) {
      let data: Uint8Array;
      try {
        const raw = await this.fs.promises.readFile(`${this.dir}/${path}`);
        data = typeof raw === "string" ? new TextEncoder().encode(raw) : new Uint8Array(raw);
      } catch {
        continue;
      }
      const { oid } = await git.hashBlob({ object: data });
      hashes.set(path, oid);
    }
    return hashes;
  }

  /** First-time setup. Idempotent, so it is safe to retry after a failure. */
  async initAndPush(files: string[]): Promise<void> {
    if (!(await this.isInitialized())) {
      await git.init({ fs: this.fs, dir: this.dir, defaultBranch: this.ref });
    }

    for (const file of files) {
      try {
        await git.add({ fs: this.fs, dir: this.dir, filepath: file });
      } catch {
        /* skip un-stageable files */
      }
    }

    if (!(await this.hasLocalBranch()) || (await this.dirtyState()) === true) {
      await git.commit({ ...this.local(), message: "sync: initial vault snapshot" });
    }

    try {
      await git.deleteRemote({ fs: this.fs, dir: this.dir, remote: "origin" });
    } catch {
      /* no such remote */
    }
    await git.addRemote({
      fs: this.fs,
      dir: this.dir,
      remote: "origin",
      url: this.remoteUrl,
    });

    await git.push({ ...this.remote(), ref: this.ref, force: false });
  }

  // ── Staging ─────────────────────────────────────────────────────────────────

  private async stage(changed: string[]): Promise<void> {
    const unsafe = findUnsafePaths(changed);
    if (unsafe.length > 0) this.onSkip?.(unsafe);
    const skip = new Set(unsafe.map((u) => u.path));

    for (const file of changed) {
      if (skip.has(file)) continue;
      if (await this.exists(file)) {
        try {
          await git.add({ fs: this.fs, dir: this.dir, filepath: file });
        } catch {
          /* ignore */
        }
      } else {
        try {
          await git.remove({ fs: this.fs, dir: this.dir, filepath: file });
        } catch {
          /* not tracked */
        }
      }
    }

    // Anything tracked but no longer on disk was deleted — drop it from the index.
    let tracked: string[] = [];
    try {
      tracked = await git.listFiles({ fs: this.fs, dir: this.dir });
    } catch {
      /* empty index */
    }
    for (const file of tracked) {
      if (skip.has(file)) continue;
      if (!(await this.exists(file))) {
        try {
          await git.remove({ fs: this.fs, dir: this.dir, filepath: file });
        } catch {
          /* ignore */
        }
      }
    }
  }

  private async commitWorkingTree(changed: string[]): Promise<void> {
    const dirty = await this.dirtyState();
    if (dirty === true || (dirty === null && changed.length > 0)) {
      await git.commit({ ...this.local(), message: `sync: ${timestamp()}` });
    }
  }

  // ── Merge ───────────────────────────────────────────────────────────────────

  /** Fetch the remote branch tip; null when the remote has no commits. */
  private async remoteTip(): Promise<string | null> {
    const heads = await this.remoteHeads();
    if (!heads[this.ref]) return null;

    const fetched = await git.fetch({ ...this.remote(), ref: this.ref, singleBranch: true });
    if (fetched.fetchHead) return fetched.fetchHead;
    return git.resolveRef({
      fs: this.fs,
      dir: this.dir,
      ref: `refs/remotes/origin/${this.ref}`,
    });
  }

  private async mergeRemote(tip: string): Promise<ConflictFile[]> {
    const localHead = await git.resolveRef({ fs: this.fs, dir: this.dir, ref: this.ref });
    if (tip === localHead) return [];

    const options = {
      fs: this.fs,
      dir: this.dir,
      ours: this.ref,
      theirs: tip,
      author: AUTHOR,
      message: "sync: merge remote changes",
      fastForwardOnly: false,
    };

    let outcome: { alreadyMerged?: boolean };
    try {
      outcome = await git.merge(options);
    } catch (err) {
      if (errCode(err) !== "MergeConflictError") throw err;
      return this.recordConflict(tip, options);
    }

    if (!outcome.alreadyMerged) {
      await git.checkout({ fs: this.fs, dir: this.dir, ref: this.ref });
    }
    return [];
  }

  private async recordConflict(
    tip: string,
    options: Parameters<typeof git.merge>[0]
  ): Promise<ConflictFile[]> {
    let paths: string[] = [];
    try {
      await git.merge({ ...options, abortOnConflict: false });
    } catch (err) {
      if (errCode(err) !== "MergeConflictError") throw err;
      paths = (err as { data: { filepaths: string[] } }).data.filepaths;
    }
    const state: MergeState = { theirs: tip, paths };
    await this.mergeState.save(state);
    return this.describeConflicts(state);
  }

  private async describeConflicts(state: MergeState): Promise<ConflictFile[]> {
    const ours = await git.resolveRef({ fs: this.fs, dir: this.dir, ref: this.ref });
    const conflicts: ConflictFile[] = [];
    for (const path of state.paths) {
      conflicts.push({
        path,
        ours: await this.blobText(ours, path),
        theirs: await this.blobText(state.theirs, path),
      });
    }
    return conflicts;
  }

  private async blobText(oid: string, filepath: string): Promise<string> {
    try {
      const { blob } = await git.readBlob({ fs: this.fs, dir: this.dir, oid, filepath });
      return new TextDecoder().decode(blob);
    } catch {
      return "";
    }
  }

  /** Commit a resolved merge with both parents so the push fast-forwards. */
  private async settleMerge(state: MergeState): Promise<void> {
    const ours = await git.resolveRef({ fs: this.fs, dir: this.dir, ref: this.ref });
    const files = new Set<string>([
      ...(await git.listFiles({ fs: this.fs, dir: this.dir, ref: ours })),
      ...(await git.listFiles({ fs: this.fs, dir: this.dir, ref: state.theirs })),
    ]);
    for (const file of files) {
      if (await this.exists(file)) {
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
      ...this.local(),
      message: "sync: merge remote changes",
      parent: [ours, state.theirs],
    });
    await this.mergeState.save(null);
  }

  private pushRef(): Promise<unknown> {
    return git.push({ ...this.remote(), ref: this.ref });
  }

  /**
   * Pull the remote in, then push. If another device pushed in between, the
   * push is rejected — re-fetch, merge and try again, up to a few times.
   */
  private async syncWithRemote(): Promise<ConflictFile[]> {
    for (let attempt = 1; ; attempt += 1) {
      const tip = await this.remoteTip();
      if (tip && (await this.hasLocalBranch())) {
        const conflicts = await this.mergeRemote(tip);
        if (conflicts.length > 0) return conflicts;
      }

      if (!(await this.hasLocalBranch())) return [];

      try {
        await this.pushRef();
        return [];
      } catch (err) {
        if (errCode(err) !== "PushRejectedError" || attempt >= MAX_PUSH_ATTEMPTS) throw err;
      }
    }
  }

  // ── Public sync API ─────────────────────────────────────────────────────────

  async sync(changed: string[]): Promise<SyncResult> {
    try {
      const pending = await this.mergeState.load();
      if (pending) {
        return { success: false, conflictFiles: await this.describeConflicts(pending) };
      }

      await this.stage(changed);
      await this.commitWorkingTree(changed);

      const conflicts = await this.syncWithRemote();
      if (conflicts.length > 0) {
        return { success: false, conflictFiles: conflicts };
      }
      return { success: true, conflictFiles: [] };
    } catch (error) {
      return {
        success: false,
        conflictFiles: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async pull(): Promise<ConflictFile[]> {
    if (!(await this.hasLocalBranch())) return [];

    const pending = await this.mergeState.load();
    if (pending) return this.describeConflicts(pending);

    const tip = await this.remoteTip();
    if (!tip) return [];
    return this.mergeRemote(tip);
  }

  /**
   * Record the user's decision for one conflicted file. When the last file is
   * resolved the merge is committed and pushed. Returns remaining conflicts.
   */
  async resolveConflict(filepath: string, resolvedContent: string): Promise<number> {
    const state = await this.mergeState.load();
    if (!state) return 0;

    await this.fs.promises.writeFile(`${this.dir}/${filepath}`, resolvedContent);
    await git.add({ fs: this.fs, dir: this.dir, filepath });

    state.paths = state.paths.filter((p) => p !== filepath);
    if (state.paths.length > 0) {
      await this.mergeState.save(state);
      return state.paths.length;
    }

    await this.settleMerge(state);
    await this.pushRef();
    return 0;
  }
}

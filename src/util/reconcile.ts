/**
 * The shape of the first sync against a chosen repository.
 *
 * The vault's own contents no longer decide anything: whether a populated
 * repository can be adopted is answered path by path in `util/adopt.ts`, which
 * compares the repository's files with the vault's before anything is cloned.
 */
export type ReconcileAction = "init-push" | "adopt" | "reconnect";

export interface ReconcileInput {
  alreadyInitialized: boolean;
  repoHasBranch: boolean;
}

/** Why a repository could not be used, in terms the UI can render. */
export type RepoSetupResult =
  | { ok: true }
  /**
   * `unverified` marks paths reported by a failed checkout rather than by the
   * content comparison: checkout also refuses a mode change or a file where the
   * repository has a folder, so their cause must not be described as content.
   */
  | { ok: false; reason: "collisions"; paths: string[]; unverified?: true }
  /** This vault already has a git history; cloning over it would destroy it. */
  | { ok: false; reason: "existing-checkout"; detail: string }
  /** The repository's history is unrelated to this vault's. */
  | { ok: false; reason: "unrelated-history" }
  /** The clone worked but pushing the vault's own files did not. */
  | { ok: false; reason: "upload-failed"; error: string };

export function decideReconcileAction(opts: ReconcileInput): ReconcileAction {
  if (opts.alreadyInitialized) return "reconnect";
  if (!opts.repoHasBranch) return "init-push";
  return "adopt";
}

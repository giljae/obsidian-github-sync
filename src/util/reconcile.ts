/**
 * Decide what the first sync against a chosen repo should do. Pure so the
 * dangerous case — a non-empty repo against a non-empty vault — is unit-tested.
 *
 * Order matters: already-initialised wins; a missing or empty repo is seeded
 * from the vault; an empty vault adopts a populated repo; and two populated
 * sides are refused rather than overwritten.
 */
export type ReconcileAction = "init-push" | "clone" | "block" | "reconnect";

export interface ReconcileInput {
  alreadyInitialized: boolean;
  repoExists: boolean;
  repoIsEmpty: boolean;
  vaultHasFiles: boolean;
}

export function decideReconcileAction(opts: ReconcileInput): ReconcileAction {
  if (opts.alreadyInitialized) return "reconnect";
  if (!opts.repoExists || opts.repoIsEmpty) return "init-push";
  if (!opts.vaultHasFiles) return "clone";
  return "block";
}

/**
 * Decide whether a populated repository can be adopted into this vault.
 *
 * The only unsafe case is a path that exists on both sides with different
 * content: cloning would overwrite the local file. A path on one side only is
 * safe — the next sync merges it in — and so is a path whose content is
 * identical, which checkout indexes as already up to date.
 */
import { isExcluded } from "./exclude";

export type AdoptionPlan =
  | { action: "clone" }
  | { action: "block"; paths: string[] };

export interface AdoptionInput {
  /** Remote path → blob OID, from the repository's tree listing. */
  remote: Map<string, string>;
  /** Local path → blob OID, for the paths that exist on both sides. */
  local: Map<string, string>;
}

export function planAdoption(input: AdoptionInput): AdoptionPlan {
  const collisions: string[] = [];
  for (const [path, oid] of input.local) {
    const remoteOid = input.remote.get(path);
    if (remoteOid !== undefined && remoteOid !== oid) collisions.push(path);
  }

  if (collisions.length > 0) return { action: "block", paths: collisions.sort() };
  return { action: "clone" };
}

/**
 * Repository files this vault will actually sync. Everything else — the config
 * folder, OS junk, the plugin's own settings file — is excluded from sync, so a
 * clone must not treat it as something to compare or to carry into the vault.
 */
export function adoptableRemotePaths(
  remote: Map<string, string>,
  excludePatterns: string[]
): string[] {
  return [...remote.keys()].filter((path) => !isExcluded(path, excludePatterns));
}

export interface CaseCollision {
  remote: string;
  local: string;
}

/**
 * Paths that are the same file on macOS, Windows and iOS but different files to
 * git. An exact-match comparison misses them, and a clone would then overwrite
 * one with the other — so they are collisions too, even when the content is
 * identical.
 */
export function caseCollisions(remotePaths: string[], localPaths: string[]): CaseCollision[] {
  const local = new Map<string, string>();
  for (const path of localPaths) local.set(path.toLowerCase(), path);

  const out: CaseCollision[] = [];
  for (const path of remotePaths) {
    const match = local.get(path.toLowerCase());
    if (match !== undefined && match !== path) out.push({ remote: path, local: match });
  }
  return out.sort((a, b) => a.remote.localeCompare(b.remote));
}

/**
 * Decide whether a populated repository can be adopted into this vault.
 *
 * The only unsafe case is a path that exists on both sides with different
 * content: cloning would either overwrite the local file or refuse midway. A
 * path on one side only is safe — the next sync merges it in — and so is a path
 * whose content is identical, which checkout indexes as already up to date.
 */
export type AdoptionPlan =
  | { action: "clone" }
  | { action: "block"; reason: "collisions"; paths: string[] }
  | { action: "block"; reason: "unverifiable" };

export interface AdoptionInput {
  /** Remote path → blob OID, from the repository's tree listing. */
  remote: Map<string, string>;
  /** Local path → blob OID, for the paths the repository also has. */
  local: Map<string, string>;
  /** GitHub truncated the tree listing, so it may be incomplete. */
  truncated: boolean;
}

export function planAdoption(input: AdoptionInput): AdoptionPlan {
  // An incomplete listing cannot prove the absence of collisions.
  if (input.truncated) return { action: "block", reason: "unverifiable" };

  const collisions: string[] = [];
  for (const [path, oid] of input.local) {
    const remoteOid = input.remote.get(path);
    if (remoteOid !== undefined && remoteOid !== oid) collisions.push(path);
  }

  if (collisions.length > 0) {
    return { action: "block", reason: "collisions", paths: collisions.sort() };
  }
  return { action: "clone" };
}

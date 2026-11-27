/**
 * Derive a GitHub repo name from a vault name, matching the familiar
 * `obsidian-<slug>` convention: lowercase, runs of non-alphanumerics collapse
 * to a single dash, leading/trailing dashes trimmed.
 */
export function vaultNameToRepoName(vaultName: string): string {
  const slug = vaultName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `obsidian-${slug || "vault"}`;
}

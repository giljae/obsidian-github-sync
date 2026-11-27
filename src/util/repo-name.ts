/**
 * Derive a GitHub repo name from a vault name, matching the familiar
 * `obsidian-<slug>` convention: lowercase, runs of non-alphanumerics collapse
 * to a single dash, leading/trailing dashes trimmed. A vault already named
 * `obsidian…` is not prefixed twice.
 */
export function vaultNameToRepoName(vaultName: string): string {
  const slug =
    vaultName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "vault";

  let base = slug;
  if (base === "obsidian") base = "vault";
  else if (base.startsWith("obsidian-")) base = base.slice("obsidian-".length);

  return `obsidian-${base}`;
}

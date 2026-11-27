import type { PluginSettings } from "../types";

export interface RepositoryRow {
  description: string;
  buttonLabel: string;
}

/** Derive the settings "Repository" row text from the current selection. */
export function repositoryRow(
  settings: Pick<PluginSettings, "repoOwner" | "repoName" | "branch">
): RepositoryRow {
  const chosen = Boolean(settings.repoOwner && settings.repoName);
  return {
    description: chosen
      ? `github.com/${settings.repoOwner}/${settings.repoName} (branch: ${settings.branch})`
      : "No repository selected yet.",
    buttonLabel: chosen ? "Change repository" : "Select repository",
  };
}

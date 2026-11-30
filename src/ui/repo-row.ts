import type { PluginSettings } from "../types";
import type { RepoPickerView } from "./repo-picker-state";

export interface RepositoryRowAction {
  label: string;
  /** Which picker view the button opens. */
  view: RepoPickerView;
}

export interface RepositoryRow {
  description: string;
  actions: RepositoryRowAction[];
}

/**
 * Derive the settings "Repository" row from the current selection. With no
 * repository chosen the row offers the two ways to get one as separate
 * buttons, so "reuse what I have" is never mistaken for "create a new one".
 */
export function repositoryRow(
  settings: Pick<PluginSettings, "repoOwner" | "repoName" | "branch">
): RepositoryRow {
  const chosen = Boolean(settings.repoOwner && settings.repoName);
  if (!chosen) {
    return {
      description:
        "No repository selected yet. Reuse one you already have, or create a new one.",
      actions: [
        { label: "Use an existing repository", view: "existing" },
        { label: "Create a new repository", view: "create" },
      ],
    };
  }
  return {
    description: `github.com/${settings.repoOwner}/${settings.repoName} (branch: ${settings.branch})`,
    actions: [{ label: "Change repository", view: "existing" }],
  };
}

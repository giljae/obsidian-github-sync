export type RepoPickerView = "existing" | "create";

export const DEFAULT_REPO_PICKER_VIEW: RepoPickerView = "existing";

export function togglePickerView(view: RepoPickerView): RepoPickerView {
  return view === "existing" ? "create" : "existing";
}

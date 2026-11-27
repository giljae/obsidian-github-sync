import { describe, it, expect } from "vitest";
import { DEFAULT_REPO_PICKER_VIEW, togglePickerView } from "../../src/ui/repo-picker-state";

describe("repo picker view state", () => {
  it("defaults to the existing-repo view", () => {
    expect(DEFAULT_REPO_PICKER_VIEW).toBe("existing");
  });
  it("toggles between the two views", () => {
    expect(togglePickerView("existing")).toBe("create");
    expect(togglePickerView("create")).toBe("existing");
  });
});

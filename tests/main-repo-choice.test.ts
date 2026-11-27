import { describe, it, expect, beforeEach } from "vitest";
import GithubRepoSyncPlugin from "../src/main";
import { DEFAULT_SETTINGS } from "../src/types";
import { __resetObsidian, __setRequestUrlHandler } from "./mocks/obsidian";

const repoJson = {
  name: "notes", full_name: "me/notes", owner: { login: "me" },
  private: true, default_branch: "main", updated_at: "2024-01-01T00:00:00Z",
};

function makePlugin() {
  const plugin = new GithubRepoSyncPlugin({} as any, {} as any);
  plugin.settings = { ...DEFAULT_SETTINGS, githubToken: "tok", githubUsername: "me" };
  (plugin as any).setStatus = () => {};
  return plugin;
}

beforeEach(() => __resetObsidian());

describe("applyRepoChoice", () => {
  it("persists and refreshes the settings tab on success", async () => {
    const plugin = makePlugin();
    let saved = 0;
    let refreshed = 0;
    plugin.saveSettings = async () => { saved += 1; };
    (plugin as any).settingsTab = { update: () => { refreshed += 1; } };
    (plugin as any).initializeRepo = async () => true;
    __setRequestUrlHandler(() => ({
      status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json: repoJson,
    }));

    await plugin.applyRepoChoice({ kind: "existing", owner: "me", name: "notes", branch: "main" });

    expect(plugin.settings.repoName).toBe("notes");
    expect(saved).toBe(1);
    expect(refreshed).toBe(1);
  });

  it("does not persist a blocked choice and restores the previous repo", async () => {
    const plugin = makePlugin();
    plugin.settings.repoOwner = "me";
    plugin.settings.repoName = "old";
    let saved = 0;
    plugin.saveSettings = async () => { saved += 1; };
    (plugin as any).settingsTab = { update: () => {} };
    (plugin as any).initializeRepo = async () => false;
    __setRequestUrlHandler(() => ({
      status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json: repoJson,
    }));

    await plugin.applyRepoChoice({ kind: "existing", owner: "me", name: "notes", branch: "main" });

    expect(plugin.settings.repoName).toBe("old");
    expect(saved).toBe(0);
  });
});

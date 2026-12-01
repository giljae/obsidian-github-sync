import { describe, it, expect, beforeEach, vi } from "vitest";
import GithubRepoSyncPlugin from "../src/main";
import { DEFAULT_SETTINGS } from "../src/types";
import { __notices, __resetObsidian, __setRequestUrlHandler } from "./mocks/obsidian";

function respond(status: number, json: unknown) {
  return { status, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json };
}

function makePlugin() {
  const plugin = new GithubRepoSyncPlugin({} as any, {} as any);
  plugin.settings = { ...DEFAULT_SETTINGS };
  (plugin as any).setStatus = () => {};
  (plugin as any).openRepoPicker = vi.fn();
  return plugin;
}

beforeEach(() => {
  __resetObsidian();
  vi.clearAllMocks();
});

describe("onConnected", () => {
  it("saves token and username when profile lookup succeeded", async () => {
    const plugin = makePlugin();
    let saved = 0;
    plugin.saveSettings = async () => {
      saved += 1;
    };
    let refreshed = 0;
    (plugin as any).settingsTab = { update: () => {
      refreshed += 1;
    } };

    await plugin.onConnected("tok", "alice");

    expect(plugin.settings.githubToken).toBe("tok");
    expect(plugin.settings.githubUsername).toBe("alice");
    expect(saved).toBe(1);
    expect(refreshed).toBe(1);
    expect((plugin as any).openRepoPicker).toHaveBeenCalledOnce();
  });

  it("saves token without username and schedules resolve", async () => {
    const plugin = makePlugin();
    plugin.saveSettings = async () => {};
    (plugin as any).settingsTab = { update: () => {} };
    __setRequestUrlHandler(() => respond(200, { login: "bob", id: 2 }));

    await plugin.onConnected("tok", "");

    expect(plugin.settings.githubToken).toBe("tok");
    expect(plugin.settings.githubUsername).toBe("");
    expect((plugin as any).openRepoPicker).toHaveBeenCalledOnce();

    await plugin.resolveGithubUsername();
    expect(plugin.settings.githubUsername).toBe("bob");
  });
});

describe("connectWithPersonalAccessToken", () => {
  it("rejects empty input", async () => {
    const plugin = makePlugin();
    await plugin.connectWithPersonalAccessToken("  ");
    expect(__notices.join(" ")).toMatch(/Enter a personal access token/i);
    expect(plugin.settings.githubToken).toBe("");
  });

  it("stores trimmed token", async () => {
    const plugin = makePlugin();
    plugin.saveSettings = async () => {};
    (plugin as any).settingsTab = { update: () => {} };
    __setRequestUrlHandler(() => respond(200, { login: "pat-user", id: 1 }));

    await plugin.connectWithPersonalAccessToken("  ghp_secret  ");

    expect(plugin.settings.githubToken).toBe("ghp_secret");
    expect((plugin as any).openRepoPicker).toHaveBeenCalled();
  });
});

describe("ensureGithubUsername", () => {
  it("returns cached login without network", async () => {
    const plugin = makePlugin();
    plugin.settings.githubUsername = "cached";
    await expect(plugin.ensureGithubUsername()).resolves.toBe("cached");
  });

  it("fetches login when missing", async () => {
    const plugin = makePlugin();
    plugin.settings.githubToken = "tok";
    plugin.saveSettings = async () => {};
    (plugin as any).settingsTab = { update: () => {} };
    __setRequestUrlHandler(() => respond(200, { login: "fetched", id: 1 }));

    await expect(plugin.ensureGithubUsername()).resolves.toBe("fetched");
  });
});

describe("applyRepoChoice create", () => {
  it("blocks create when username cannot be resolved", async () => {
    const plugin = makePlugin();
    plugin.settings.githubToken = "tok";
    plugin.saveSettings = async () => {};
    (plugin as any).settingsTab = { update: () => {} };
    // Non-transient failure: no long backoff loop in tests.
    __setRequestUrlHandler(() => respond(401, { message: "Bad credentials" }));

    await plugin.applyRepoChoice({
      kind: "create",
      name: "vault",
      private: true,
      description: "",
    });

    expect(__notices.join(" ")).toMatch(/Could not load your GitHub username/i);
    expect(plugin.settings.repoName).toBe("");
  });
});
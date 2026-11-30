import { describe, it, expect, beforeEach } from "vitest";
import GithubRepoSyncPlugin from "../src/main";
import { DEFAULT_SETTINGS } from "../src/types";
import { __notices, __resetObsidian, __setRequestUrlHandler } from "./mocks/obsidian";

const CONFLICT = Object.assign(
  new Error("Your local changes to the following files would be overwritten by checkout: a.md"),
  { code: "CheckoutConflictError", data: { filepaths: ["a.md"] } }
);

function treeHandler(files: Array<[string, string]>, truncated = false) {
  __setRequestUrlHandler((p) =>
    p.url.includes("/git/ref/")
      ? {
          status: 200,
          headers: {},
          arrayBuffer: new ArrayBuffer(0),
          text: "",
          json: { object: { sha: "c" } },
        }
      : {
          status: 200,
          headers: {},
          arrayBuffer: new ArrayBuffer(0),
          text: "",
          json: {
            truncated,
            tree: files.map(([path, sha]) => ({ path, mode: "100644", type: "blob", sha })),
          },
        }
  );
}

function makePlugin(opts: { files: string[]; sync: Record<string, unknown> }) {
  const plugin = new GithubRepoSyncPlugin({} as any, {} as any);
  plugin.settings = {
    ...DEFAULT_SETTINGS,
    githubToken: "tok",
    githubUsername: "me",
    repoOwner: "me",
    repoName: "notes",
    branch: "trunk",
  };
  (plugin as any).app = {
    vault: {
      configDir: ".obsidian",
      getFiles: () => opts.files.map((path) => ({ path })),
    },
  };
  (plugin as any).setStatus = () => {};
  (plugin as any).makeGitSync = () => ({
    isInitialized: async () => false,
    hasLocalBranch: async () => false,
    hasRemoteBranch: async () => true,
    clone: async () => true,
    initAndPush: async () => {},
    localFileHashes: async () => new Map(),
    ...opts.sync,
  });
  (plugin as any).bootSyncEngine = async () => {};
  (plugin as any).runFullSync = async () => {};
  return plugin;
}

beforeEach(() => __resetObsidian());

describe("initializeRepo", () => {
  it("clones and then syncs when the vault only has the start note", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    let cloned = 0;
    let hashed: string[] | null = null;
    let synced = 0;
    const plugin = makePlugin({
      files: ["환영합니다.md"],
      sync: {
        clone: async () => {
          cloned += 1;
          return true;
        },
        localFileHashes: async (paths: string[]) => {
          hashed = paths;
          return new Map();
        },
      },
    });
    (plugin as any).runFullSync = async () => {
      synced += 1;
    };

    expect(await (plugin as any).initializeRepo()).toEqual({ ok: true });
    expect(cloned).toBe(1);
    expect(synced).toBe(1);
    expect(hashed).toEqual([]);
    expect(__notices.join(" ")).toContain("uploaded 1 local file");
  });

  it("hashes only the paths the repository also has", async () => {
    treeHandler([["shared.md", "same"], ["only-remote.md", "x"]]);
    let hashed: string[] | null = null;
    const plugin = makePlugin({
      files: ["shared.md", "환영합니다.md"],
      sync: {
        localFileHashes: async (paths: string[]) => {
          hashed = paths;
          return new Map([["shared.md", "same"]]);
        },
      },
    });

    expect(await (plugin as any).initializeRepo()).toEqual({ ok: true });
    expect(hashed).toEqual(["shared.md"]);
  });

  it("blocks with the differing paths and does not clone", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    let cloned = 0;
    const plugin = makePlugin({
      files: ["a.md"],
      sync: {
        clone: async () => {
          cloned += 1;
          return true;
        },
        localFileHashes: async () => new Map([["a.md", "local-oid"]]),
      },
    });

    expect(await (plugin as any).initializeRepo()).toEqual({
      ok: false,
      reason: "collisions",
      paths: ["a.md"],
    });
    expect(cloned).toBe(0);
  });

  it("blocks as unverifiable when GitHub truncated the tree", async () => {
    treeHandler([["a.md", "repo-oid"]], true);
    const plugin = makePlugin({ files: ["a.md"], sync: {} });
    expect(await (plugin as any).initializeRepo()).toEqual({
      ok: false,
      reason: "unverifiable",
    });
  });

  it("reports a checkout conflict during clone as collisions", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    const plugin = makePlugin({
      files: ["환영합니다.md"],
      sync: {
        clone: async () => {
          throw CONFLICT;
        },
      },
    });
    expect(await (plugin as any).initializeRepo()).toEqual({
      ok: false,
      reason: "collisions",
      paths: ["a.md"],
    });
  });

  it("reconnects without touching the network when already initialised", async () => {
    __setRequestUrlHandler(() => {
      throw new Error("no network expected");
    });
    let booted = 0;
    const plugin = makePlugin({
      files: [],
      sync: { isInitialized: async () => true, hasLocalBranch: async () => true },
    });
    (plugin as any).bootSyncEngine = async () => {
      booted += 1;
    };
    expect(await (plugin as any).initializeRepo()).toEqual({ ok: true });
    expect(booted).toBe(1);
  });

  it("stops the previous sync engine only when setup succeeds", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    let stopped = 0;
    const okPlugin = makePlugin({ files: ["환영합니다.md"], sync: {} });
    (okPlugin as any).syncQueue = {
      stop: () => {
        stopped += 1;
      },
      flushNow: async () => {},
    };
    await (okPlugin as any).initializeRepo();
    expect(stopped).toBe(1);

    stopped = 0;
    treeHandler([["a.md", "repo-oid"]]);
    const blockedPlugin = makePlugin({
      files: ["a.md"],
      sync: { localFileHashes: async () => new Map([["a.md", "local-oid"]]) },
    });
    (blockedPlugin as any).syncQueue = {
      stop: () => {
        stopped += 1;
      },
      flushNow: async () => {},
    };
    await (blockedPlugin as any).initializeRepo();
    expect(stopped).toBe(0);
  });
});

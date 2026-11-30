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

function makePlugin(opts: {
  files: string[];
  sync?: Record<string, unknown>;
  /** Files that exist on disk but are not syncable (excluded config, OS junk). */
  localPaths?: string[];
}) {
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
      adapter: { basePath: "" },
    },
  };
  (plugin as any).setStatus = () => {};
  (plugin as any).localVaultPaths = async () => new Set(opts.localPaths ?? opts.files);
  (plugin as any).makeGitSync = () => ({
    isInitialized: async () => false,
    hasLocalBranch: async () => false,
    hasRemoteBranch: async () => true,
    remoteCommit: async () => "remote-commit",
    hasCommitObject: async () => true,
    clone: async () => true,
    initAndPush: async () => {},
    localFileHashes: async () => new Map(),
    ...opts.sync,
  });
  (plugin as any).bootSyncEngine = async () => {};
  (plugin as any).runFullSync = async () => ({ success: true, conflictFiles: [] });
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
      return { success: true, conflictFiles: [] };
    };

    expect(await (plugin as any).initializeRepo()).toEqual({ ok: true });
    expect(cloned).toBe(1);
    expect(synced).toBe(1);
    expect(hashed).toEqual([]);
    expect(__notices.join(" ")).toContain("uploaded 1 local file");
  });

  it("hashes only the paths the repository also has", async () => {
    treeHandler([
      ["shared.md", "same"],
      ["only-remote.md", "x"],
    ]);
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
    // `unverified`: checkout also refuses a mode change or a file where the
    // repository has a folder, so the modal must not claim the content differs.
    expect(await (plugin as any).initializeRepo()).toEqual({
      ok: false,
      reason: "collisions",
      paths: ["a.md"],
      unverified: true,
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
    const okPlugin = makePlugin({ files: ["환영합니다.md"] });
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

describe("initializeRepo — refusing to clone over an existing checkout", () => {
  it("never clones into a vault whose .git holds other history", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    let cloned = 0;
    // Initialised, but no branch named `trunk`: the previous repository used `main`.
    const plugin = makePlugin({
      files: ["note.md"],
      sync: {
        isInitialized: async () => true,
        hasLocalBranch: async () => false,
        clone: async () => {
          cloned += 1;
          return true;
        },
      },
    });

    expect(await (plugin as any).initializeRepo()).toEqual({
      ok: false,
      reason: "existing-checkout",
      detail: "trunk",
    });
    expect(cloned).toBe(0);
  });
});

describe("initializeRepo — excluded paths", () => {
  it("blocks when an excluded local file differs from the repository's copy", async () => {
    // The repository commits .obsidian/app.json, which every vault also has.
    treeHandler([
      ["a.md", "repo-oid"],
      [".obsidian/app.json", "remote-config"],
    ]);
    let cloned = 0;
    const plugin = makePlugin({
      files: ["환영합니다.md"],
      localPaths: ["환영합니다.md", ".obsidian/app.json"],
      sync: {
        clone: async () => {
          cloned += 1;
          return true;
        },
        localFileHashes: async (paths: string[]) =>
          new Map(paths.map((path) => [path, path === "a.md" ? "repo-oid" : "local-config"])),
      },
    });

    expect(await (plugin as any).initializeRepo()).toEqual({
      ok: false,
      reason: "collisions",
      paths: [".obsidian/app.json"],
    });
    expect(cloned).toBe(0);
  });

  it("clones when the repository's excluded files match the vault's", async () => {
    treeHandler([
      ["a.md", "repo-oid"],
      [".DS_Store", "junk"],
    ]);
    const plugin = makePlugin({
      files: ["환영합니다.md"],
      localPaths: ["환영합니다.md", ".DS_Store"],
      sync: {
        localFileHashes: async (paths: string[]) => new Map(paths.map((p) => [p, "junk"])),
      },
    });
    expect(await (plugin as any).initializeRepo()).toEqual({ ok: true });
  });
});

describe("initializeRepo — paths that differ only by letter case", () => {
  it("blocks instead of letting the clone overwrite the vault's file", async () => {
    treeHandler([["Notes/Todo.md", "repo-oid"]]);
    let cloned = 0;
    const plugin = makePlugin({
      files: ["notes/todo.md"],
      sync: {
        clone: async () => {
          cloned += 1;
          return true;
        },
      },
    });

    expect(await (plugin as any).initializeRepo()).toEqual({
      ok: false,
      reason: "collisions",
      paths: ["notes/todo.md (repository has Notes/Todo.md)"],
    });
    expect(cloned).toBe(0);
  });
});

describe("initializeRepo — switching repositories", () => {
  it("refuses to adopt a repository whose histories are unrelated", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    let cloned = 0;
    const plugin = makePlugin({
      files: ["note.md"],
      sync: {
        // Initialised, and the branch exists locally — the old "reconnect" path.
        isInitialized: async () => true,
        hasLocalBranch: async () => true,
        hasCommitObject: async (oid: string) => oid !== "remote-commit",
        clone: async () => {
          cloned += 1;
          return true;
        },
      },
    });
    // The remote branch tip is a commit this checkout has never seen.
    __setRequestUrlHandler((p) =>
      p.url.includes("/git/ref/")
        ? {
            status: 200,
            headers: {},
            arrayBuffer: new ArrayBuffer(0),
            text: "",
            json: { object: { sha: "remote-commit" } },
          }
        : {
            status: 200,
            headers: {},
            arrayBuffer: new ArrayBuffer(0),
            text: "",
            json: {
              truncated: false,
              tree: [{ path: "a.md", mode: "100644", type: "blob", sha: "repo-oid" }],
            },
          }
    );

    expect(await (plugin as any).initializeRepo()).toEqual({
      ok: false,
      reason: "unrelated-history",
    });
    expect(cloned).toBe(0);
  });
});

describe("initializeRepo — failed first upload", () => {
  it("reports a failed upload instead of claiming success", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    const plugin = makePlugin({ files: ["환영합니다.md"] });
    (plugin as any).runFullSync = async () => ({
      success: false,
      conflictFiles: [],
      error: "push rejected",
    });

    const result = await (plugin as any).initializeRepo();
    expect(result).toEqual({ ok: false, reason: "upload-failed", error: "push rejected" });
    expect(__notices.join(" ")).not.toContain("uploaded 1 local file");
  });
});

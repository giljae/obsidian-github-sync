import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  __setRequestUrlHandler,
  __resetObsidian,
  type RequestUrlParam,
} from "../mocks/obsidian";
import {
  getAuthenticatedUser,
  getRepo,
  createRepo,
  repoExists,
  listRepos,
  listRepoFiles,
} from "../../src/github/api";

function res(status: number, json: unknown) {
  return { status, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json };
}

let calls: RequestUrlParam[];

beforeEach(() => {
  calls = [];
  __resetObsidian();
});

it("getAuthenticatedUser hits GET /user with a bearer token", async () => {
  __setRequestUrlHandler((p) => {
    calls.push(p);
    return res(200, { login: "me", id: 1 });
  });
  const user = await getAuthenticatedUser("tok");
  expect(user.login).toBe("me");
  expect(calls[0].method ?? "GET").toBe("GET");
  expect(calls[0].url).toBe("https://api.github.com/user");
  expect(calls[0].headers?.Authorization).toBe("Bearer tok");
});

describe("getAuthenticatedUser retry", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries after transient requestUrl failures", async () => {
    vi.useFakeTimers();
    let attempts = 0;
    __setRequestUrlHandler(() => {
      attempts++;
      if (attempts === 1) {
        throw new Error('Unable to resolve host "api.github.com"');
      }
      return res(200, { login: "mobile", id: 1 });
    });

    const promise = getAuthenticatedUser("tok");
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toMatchObject({ login: "mobile" });
    expect(attempts).toBeGreaterThanOrEqual(2);
  });
});

it("getRepo returns null on 404 and the object on 200", async () => {
  __setRequestUrlHandler((p) => {
    calls.push(p);
    return res(p.url.endsWith("/nope") ? 404 : 200, { name: "r" });
  });
  expect(await getRepo("tok", "me", "nope")).toBeNull();
  expect(await getRepo("tok", "me", "r")).toEqual({ name: "r" });
});

it("createRepo posts private auto_init:false to /user/repos", async () => {
  __setRequestUrlHandler((p) => {
    calls.push(p);
    return res(201, { name: "new" });
  });
  await createRepo("tok", "new", "desc");
  expect(calls[0].url).toBe("https://api.github.com/user/repos");
  expect(calls[0].method).toBe("POST");
  const body = JSON.parse(calls[0].body as string);
  expect(body).toMatchObject({ name: "new", description: "desc", private: true, auto_init: false });
});

it("repoExists reflects 200 vs 404", async () => {
  __setRequestUrlHandler((p) => res(p.url.includes("/missing") ? 404 : 200, {}));
  expect(await repoExists("tok", "me", "here")).toBe(true);
  expect(await repoExists("tok", "me", "missing")).toBe(false);
});

it("listRepos paginates until a short page", async () => {
  const page1 = Array.from({ length: 100 }, (_, i) => ({ name: `r${i}` }));
  const page2 = [{ name: "x" }, { name: "y" }, { name: "z" }];
  __setRequestUrlHandler((p) => {
    calls.push(p);
    const page = new URL(p.url).searchParams.get("page");
    return res(200, page === "2" ? page2 : page1);
  });
  const all = await listRepos("tok");
  expect(all).toHaveLength(103);
  expect(calls).toHaveLength(2);
  expect(new URL(calls[0].url).searchParams.get("affiliation")).toBe(
    "owner,collaborator,organization_member"
  );
  expect(new URL(calls[1].url).searchParams.get("page")).toBe("2");
});

it("throws on other >=400", async () => {
  __setRequestUrlHandler(() => res(500, { message: "boom" }));
  await expect(getAuthenticatedUser("tok")).rejects.toThrow(/500/);
});

it("listRepoFiles resolves the branch then reads the recursive tree", async () => {
  __setRequestUrlHandler((p) => {
    calls.push(p);
    if (p.url.includes("/git/ref/heads/")) return res(200, { object: { sha: "commit1", type: "commit" } });
    return res(200, {
      truncated: false,
      tree: [
        { path: "a.md", mode: "100644", type: "blob", sha: "blob-a" },
        { path: "notes", mode: "040000", type: "tree", sha: "tree-1" },
        { path: "vendor", mode: "160000", type: "commit", sha: "sub" },
      ],
    });
  });

  const tree = await listRepoFiles("tok", "me", "notes", "trunk");

  expect(calls[0].url).toBe("https://api.github.com/repos/me/notes/git/ref/heads/trunk");
  expect(calls[1].url).toBe("https://api.github.com/repos/me/notes/git/trees/commit1?recursive=1");
  expect([...tree.files]).toEqual([["a.md", "blob-a"]]);
  expect(tree.truncated).toBe(false);
});

it("listRepoFiles reports a truncated tree", async () => {
  __setRequestUrlHandler((p) =>
    p.url.includes("/git/ref/")
      ? res(200, { object: { sha: "c" } })
      : res(200, { truncated: true, tree: [] })
  );
  expect((await listRepoFiles("tok", "me", "notes", "main")).truncated).toBe(true);
});

it("listRepoFiles encodes each part of a branch name", async () => {
  __setRequestUrlHandler((p) => {
    calls.push(p);
    return p.url.includes("/git/ref/")
      ? res(200, { object: { sha: "c" } })
      : res(200, { truncated: false, tree: [] });
  });
  await listRepoFiles("tok", "me", "notes", "feature/#12");
  expect(calls[0].url).toBe("https://api.github.com/repos/me/notes/git/ref/heads/feature%2F%2312");
});

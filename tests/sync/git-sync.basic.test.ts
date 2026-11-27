import { describe, it, expect, afterEach } from "vitest";
import { makeTestRemote, type TestRemote } from "../helpers/local-remote";

let remote: TestRemote | undefined;

afterEach(async () => {
  await remote?.close();
  remote = undefined;
});

describe("GitSync basic operations", () => {
  it("initAndPush creates the branch and pushes files", async () => {
    remote = await makeTestRemote();
    const work = `${remote.root}/w1`;
    const sync = remote.makeSync(work);
    remote.write(work, "a.md", "hello");
    await sync.initAndPush(["a.md"]);

    const other = `${remote.root}/w2`;
    const cloner = remote.makeSync(other);
    expect(await cloner.clone()).toBe(true);
    expect(remote.read(other, "a.md")).toBe("hello");
  });

  it("clone of an empty remote returns false, then initAndPush succeeds", async () => {
    remote = await makeTestRemote();
    const work = `${remote.root}/w1`;
    const sync = remote.makeSync(work);
    expect(await sync.clone()).toBe(false);

    remote.write(work, "a.md", "hi");
    await sync.initAndPush(["a.md"]);
    expect(await sync.hasLocalBranch()).toBe(true);
  });

  it("initAndPush is idempotent", async () => {
    remote = await makeTestRemote();
    const work = `${remote.root}/w1`;
    const sync = remote.makeSync(work);
    remote.write(work, "a.md", "hi");
    await sync.initAndPush(["a.md"]);
    await sync.initAndPush(["a.md"]);
    expect(await sync.hasLocalBranch()).toBe(true);
  });
});

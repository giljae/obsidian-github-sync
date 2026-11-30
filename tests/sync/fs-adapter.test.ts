import { describe, it, expect } from "vitest";
import type { DataAdapter } from "obsidian";
import { MemoryAdapter } from "../helpers/memory-adapter";
import { createFsAdapter } from "../../src/sync/fs-adapter";

function make(vaultPath: string) {
  const adapter = new MemoryAdapter();
  return createFsAdapter(adapter as unknown as DataAdapter, vaultPath);
}

describe("createFsAdapter", () => {
  it("writes and reads utf8 files through the base path", async () => {
    const fs = make("/vault");
    await fs.promises.writeFile("/vault/a.txt", "hi");
    expect(await fs.promises.readFile("/vault/a.txt", { encoding: "utf8" })).toBe("hi");
  });

  it("rejects reading a missing file with ENOENT", async () => {
    const fs = make("/vault");
    await expect(fs.promises.readFile("/vault/missing.txt")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("creates missing parent dirs on write", async () => {
    const fs = make("/vault");
    await fs.promises.writeFile("/vault/notes/sub/a.md", "x");
    expect(await fs.promises.readFile("/vault/notes/sub/a.md", { encoding: "utf8" })).toBe("x");
  });

  it("lists directory children", async () => {
    const fs = make("/vault");
    await fs.promises.writeFile("/vault/a.txt", "a");
    await fs.promises.writeFile("/vault/notes/b.md", "b");
    expect((await fs.promises.readdir("/vault")).sort()).toEqual(["a.txt", "notes"]);
  });

  it("stats the root as a directory and rejects missing paths", async () => {
    const fs = make("/vault");
    expect((await fs.promises.stat("/vault")).isDirectory()).toBe(true);
    await expect(fs.promises.stat("/vault/missing")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("works with an empty vaultPath (mobile)", async () => {
    const fs = make("");
    await fs.promises.writeFile("a.txt", "hi");
    expect(await fs.promises.readFile("a.txt", { encoding: "utf8" })).toBe("hi");
    expect((await fs.promises.stat(".")).isDirectory()).toBe(true);
  });

  it("rmdir removes a folder and its contents when recursive", async () => {
    const fs = make("/vault");
    await fs.promises.writeFile("/vault/.git/config", "x");
    await fs.promises.writeFile("/vault/.git/refs/heads/main", "y");
    await fs.promises.rmdir("/vault/.git", { recursive: true });
    await expect(fs.promises.stat("/vault/.git")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("treats '.', './' and './x' as the vault root and its children (mobile)", async () => {
    // isomorphic-git builds paths as `${dir}/${fullpath}`, so with an empty
    // vaultPath it asks for "./" and "./a.md" rather than "." and "a.md".
    const fs = make("");
    await fs.promises.writeFile("a.md", "hi");

    await expect(fs.promises.stat(".")).resolves.toMatchObject({ type: "dir" });
    await expect(fs.promises.lstat("./")).resolves.toMatchObject({ type: "dir" });
    await expect(fs.promises.lstat("/.")).resolves.toMatchObject({ type: "dir" });
    await expect(fs.promises.stat("./a.md")).resolves.toMatchObject({ type: "file" });
    expect((await fs.promises.readdir("./")).sort()).toEqual(["a.md"]);
  });
});

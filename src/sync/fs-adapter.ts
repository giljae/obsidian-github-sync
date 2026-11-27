import { Buffer } from "buffer/";
import type { DataAdapter } from "obsidian";

/** Node-style error carrying an errno `code`, which isomorphic-git inspects. */
function fsError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

export interface FsStats {
  type: "file" | "dir";
  mode: number;
  size: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
  uid: number;
  gid: number;
  dev: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface FsPromises {
  readFile(path: string, options?: { encoding?: string }): Promise<Buffer | string>;
  writeFile(path: string, data: string | Buffer | Uint8Array): Promise<void>;
  unlink(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  mkdir(path: string, options?: unknown): Promise<void>;
  rmdir(path: string): Promise<void>;
  stat(path: string): Promise<FsStats>;
  lstat(path: string): Promise<FsStats>;
  readlink(path: string): Promise<string>;
  symlink(target: string, path: string): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
}

/**
 * Bridge Obsidian's DataAdapter to the fs-like interface isomorphic-git needs.
 *
 * isomorphic-git hands in paths prefixed with the vault base path; the adapter
 * only understands vault-relative paths, so the prefix is stripped. On mobile
 * the base path is "" and paths are already relative.
 */
export function createFsAdapter(
  adapter: DataAdapter,
  vaultPath: string
): { promises: FsPromises } {
  const base = vaultPath.replace(/\\/g, "/").replace(/\/+$/, "");

  function rel(absPath: string): string {
    const normalised = absPath.replace(/\\/g, "/");
    if (base && (normalised === base || normalised.startsWith(`${base}/`))) {
      return normalised.slice(base.length).replace(/^\/+/, "");
    }
    if (normalised === "." || normalised === "/") return "";
    return normalised.replace(/^\/+/, "");
  }

  const promises: FsPromises = {
    async readFile(path, options) {
      try {
        const content = await adapter.readBinary(rel(path));
        if (options?.encoding === "utf8") return Buffer.from(content).toString("utf8");
        return Buffer.from(content);
      } catch {
        throw fsError("ENOENT", `ENOENT: no such file or directory, open '${path}'`);
      }
    },

    async writeFile(path, data) {
      const relative = rel(path);
      const parts = relative.split("/");
      if (parts.length > 1) {
        try {
          await adapter.mkdir(parts.slice(0, -1).join("/"));
        } catch {
          /* parent already exists */
        }
      }
      if (typeof data === "string") {
        await adapter.write(relative, data);
      } else {
        // Copy into a fresh ArrayBuffer: the source may view a larger buffer.
        const exact = new ArrayBuffer(data.byteLength);
        new Uint8Array(exact).set(data);
        await adapter.writeBinary(relative, exact);
      }
    },

    async unlink(path) {
      try {
        await adapter.remove(rel(path));
      } catch {
        /* not found — nothing to do */
      }
    },

    async readdir(path) {
      try {
        const result = await adapter.list(rel(path));
        const files = result.files.map((f) => f.split("/").pop() as string);
        const folders = result.folders.map((f) => f.split("/").pop() as string);
        return [...folders, ...files];
      } catch {
        throw fsError("ENOENT", `ENOENT: no such file or directory, scandir '${path}'`);
      }
    },

    async mkdir(path) {
      try {
        await adapter.mkdir(rel(path));
      } catch {
        /* already exists */
      }
    },

    async rmdir() {
      /* isomorphic-git calls rmdir on cleanup — safe to ignore */
    },

    async stat(path) {
      try {
        const relPath = rel(path);
        const s =
          relPath === ""
            ? { type: "folder", size: 0, mtime: Date.now(), ctime: Date.now() }
            : await adapter.stat(relPath);
        if (!s) throw new Error("no stat");
        const isDir = s.type !== "file";
        return {
          type: isDir ? "dir" : "file",
          mode: isDir ? 0o040755 : 0o100644,
          size: s.size ?? 0,
          ino: 0,
          mtimeMs: s.mtime ?? Date.now(),
          ctimeMs: s.ctime ?? Date.now(),
          uid: 1,
          gid: 1,
          dev: 1,
          isFile: () => !isDir,
          isDirectory: () => isDir,
          isSymbolicLink: () => false,
        };
      } catch {
        throw fsError("ENOENT", `ENOENT: no such file or directory, stat '${path}'`);
      }
    },

    async lstat(path) {
      return promises.stat(path);
    },

    async readlink(path) {
      throw fsError("EINVAL", `EINVAL: readlink not supported '${path}'`);
    },

    async symlink() {
      throw fsError("EINVAL", "EINVAL: symlink not supported");
    },

    async chmod() {
      /* no-op on mobile */
    },
  };

  return { promises };
}

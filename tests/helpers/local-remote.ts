import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import * as git from "isomorphic-git";
import type { DataAdapter } from "obsidian";
import { GitSync, type FsLike, type HttpClient } from "../../src/sync/git-sync";
import type { UnsafePath } from "../../src/util/path-safety";

/**
 * isomorphic-git cannot push/clone a local path directly — it always needs an
 * http client. So tests spin up a real git smart-HTTP server backed by the
 * system `git http-backend` and talk to it with a Node http client.
 */

const nodeHttp: HttpClient = {
  async request({ url, method, headers, body }) {
    const u = new URL(url);
    const chunks: Buffer[] = [];
    if (body) {
      for await (const chunk of body) chunks.push(Buffer.from(chunk));
    }
    const payload = Buffer.concat(chunks);

    return await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname + u.search,
          method: method ?? "GET",
          headers: headers as http.OutgoingHttpHeaders,
        },
        (res) => {
          const out: Buffer[] = [];
          res.on("data", (d: Buffer) => out.push(d));
          res.on("end", () => {
            const buf = Buffer.concat(out);
            async function* responseBody() {
              yield new Uint8Array(buf);
            }
            resolve({
              url,
              method: method ?? "GET",
              statusCode: res.statusCode ?? 200,
              statusMessage: res.statusMessage ?? "OK",
              headers: res.headers as Record<string, string>,
              body: responseBody(),
            });
          });
        }
      );
      req.on("error", reject);
      req.end(payload);
    });
  },
};

/** Exported so tests can wrap it (e.g. to simulate a concurrent push). */
export const testHttp = nodeHttp;

function startHttpBackend(projectRoot: string): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const [pathname, query = ""] = (req.url ?? "/").split("?");
      const env = {
        ...process.env,
        GIT_PROJECT_ROOT: projectRoot,
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: pathname,
        QUERY_STRING: query,
        REQUEST_METHOD: req.method ?? "GET",
        CONTENT_TYPE: req.headers["content-type"] ?? "",
        REMOTE_USER: "tester",
      };
      const child = spawn("git", ["http-backend"], { env });
      let stdout = Buffer.alloc(0);
      child.stdout.on("data", (d: Buffer) => (stdout = Buffer.concat([stdout, d])));
      child.on("close", () => {
        const crlf = stdout.indexOf("\r\n\r\n");
        const lf = stdout.indexOf("\n\n");
        const idx = crlf >= 0 ? crlf : lf;
        const sepLength = crlf >= 0 ? 4 : 2;
        const headerText = stdout.slice(0, idx).toString("utf8");
        const body = stdout.slice(idx + sepLength);

        let status = 200;
        const headers: Record<string, string> = {};
        for (const line of headerText.split(/\r?\n/)) {
          const s = /^Status:\s*(\d+)/i.exec(line);
          if (s) {
            status = parseInt(s[1], 10);
            continue;
          }
          const m = /^([^:]+):\s*(.*)$/.exec(line);
          if (m) headers[m[1]] = m[2];
        }
        res.writeHead(status, headers);
        res.end(body);
      });
      req.pipe(child.stdin);
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: (server.address() as { port: number }).port });
    });
  });
}

export interface TestRemote {
  root: string;
  url: string;
  makeSync(dir: string, opts?: { http?: HttpClient; onSkip?: (unsafe: UnsafePath[]) => void }): GitSync;
  write(dir: string, rel: string, content: string): void;
  read(dir: string, rel: string): string;
  exists(dir: string, rel: string): boolean;
  close(): Promise<void>;
}

export async function makeTestRemote(): Promise<TestRemote> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "grs-"));
  const remoteDir = path.join(root, "remote.git");
  fs.mkdirSync(remoteDir);
  await git.init({ fs, dir: remoteDir, bare: true, defaultBranch: "main" });

  const { server, port } = await startHttpBackend(root);
  const url = `http://127.0.0.1:${port}/remote.git`;

  return {
    root,
    url,
    makeSync(dir: string, opts: { http?: HttpClient; onSkip?: (unsafe: UnsafePath[]) => void } = {}) {
      fs.mkdirSync(dir, { recursive: true });
      return new GitSync({
        adapter: {} as DataAdapter,
        vaultPath: dir,
        token: "x",
        username: "tester",
        repoName: "remote",
        branch: "main",
        fs: fs as unknown as FsLike,
        http: opts.http ?? nodeHttp,
        remoteUrl: url,
        onSkip: opts.onSkip,
      });
    },
    write(dir, rel, content) {
      const target = path.join(dir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    },
    read(dir, rel) {
      return fs.readFileSync(path.join(dir, rel), "utf8");
    },
    exists(dir, rel) {
      return fs.existsSync(path.join(dir, rel));
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

import { requestUrl } from "obsidian";
import type { GitHttpRequest, GitHttpResponse, HttpClient } from "isomorphic-git";

/** Read an async request body fully into one ArrayBuffer. */
async function drain(body: AsyncIterableIterator<Uint8Array>): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let length = 0;
  for await (const part of body) {
    parts.push(part);
    length += part.length;
  }
  const merged = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }
  return merged.buffer;
}

/** Yield one chunk — isomorphic-git only needs an async iterable. */
async function* singleChunk(buffer: ArrayBuffer): AsyncIterableIterator<Uint8Array> {
  yield new Uint8Array(buffer);
}

/**
 * An isomorphic-git HTTP client built on Obsidian's `requestUrl`, which works
 * on mobile and bypasses CORS. Authentication headers are supplied by
 * isomorphic-git itself via the `onAuth` callbacks.
 */
export function createRequestUrlClient(): HttpClient {
  return {
    async request(request: GitHttpRequest): Promise<GitHttpResponse> {
      const method = request.method ?? "GET";
      const response = await requestUrl({
        url: request.url,
        method,
        headers: request.headers,
        body: request.body ? await drain(request.body) : undefined,
        throw: false,
      });
      return {
        url: request.url,
        method,
        statusCode: response.status,
        statusMessage: "OK",
        headers: response.headers,
        body: singleChunk(response.arrayBuffer),
      };
    },
  };
}

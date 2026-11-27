import { requestUrl, type RequestUrlParam, type RequestUrlResponse } from "obsidian";

/**
 * The single HTTP entry point for the plugin. Everything routes through
 * Obsidian's `requestUrl` (CORS-safe, works on mobile). Never use fetch/axios.
 */
export async function httpRequest(params: RequestUrlParam): Promise<RequestUrlResponse> {
  return requestUrl(params);
}

import { httpRequest } from "../http";
import { CLIENT_ID, GITHUB_DEVICE_URL, GITHUB_TOKEN_URL } from "../constants";
import type { DeviceFlowResponse } from "../types";
import { isTransientNetworkError } from "../util/network";

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

interface TokenResponse {
  access_token?: string;
  error?: string;
}

/** Ask GitHub for a device + user code (step 1 of Device Flow). */
export async function requestDeviceCode(): Promise<DeviceFlowResponse> {
  const response = await httpRequest({
    url: GITHUB_DEVICE_URL,
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: CLIENT_ID, scope: "repo" }),
    throw: false,
  });

  if (response.status >= 400) {
    throw new Error(`GitHub device code request failed (${response.status})`);
  }
  return response.json as DeviceFlowResponse;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Poll for the access token until the user approves in the browser.
 * `sleep` is injectable so tests run instantly.
 */
export async function pollForToken(
  deviceCode: string,
  intervalSeconds: number,
  expiresInSeconds: number,
  sleep: (ms: number) => Promise<void> = defaultSleep
): Promise<string> {
  let interval = intervalSeconds;
  let waited = 0;

  for (;;) {
    if (waited >= expiresInSeconds) {
      throw new Error("Device code expired. Please try connecting again.");
    }
    await sleep(interval * 1000);
    waited += interval;

    let response;
    try {
      response = await httpRequest({
        url: GITHUB_TOKEN_URL,
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: CLIENT_ID,
          device_code: deviceCode,
          grant_type: DEVICE_GRANT,
        }),
        throw: false,
      });
    } catch (err) {
      if (isTransientNetworkError(err)) continue;
      throw err;
    }

    const data = response.json as TokenResponse;
    if (data.access_token) return data.access_token;

    switch (data.error) {
      case "authorization_pending":
        break;
      case "slow_down":
        interval += 5;
        break;
      case "expired_token":
        throw new Error("Device code expired. Please try connecting again.");
      case "access_denied":
        throw new Error("Access denied. You cancelled the GitHub authorization.");
      default:
        throw new Error(`GitHub device flow error: ${data.error ?? "unknown"}`);
    }
  }
}

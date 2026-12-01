import { describe, it, expect, beforeEach } from "vitest";
import {
  __setRequestUrlHandler,
  __resetObsidian,
  type RequestUrlParam,
} from "../mocks/obsidian";
import { requestDeviceCode, pollForToken } from "../../src/auth/github-device";
import { CLIENT_ID } from "../../src/constants";

function res(status: number, json: unknown) {
  return { status, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json };
}

let calls: RequestUrlParam[];

beforeEach(() => {
  calls = [];
  __resetObsidian();
});

it("requestDeviceCode posts client_id and scope=repo", async () => {
  __setRequestUrlHandler((p) => {
    calls.push(p);
    return res(200, {
      device_code: "d",
      user_code: "USER-CODE",
      verification_uri: "https://github.com/login/device",
      expires_in: 900,
      interval: 5,
    });
  });
  const flow = await requestDeviceCode();
  expect(flow.device_code).toBe("d");
  expect(calls[0].url).toBe("https://github.com/login/device/code");
  expect(calls[0].method).toBe("POST");
  const body = JSON.parse(calls[0].body as string);
  expect(body).toMatchObject({ client_id: CLIENT_ID, scope: "repo" });
});

it("pollForToken handles pending then slow_down then success", async () => {
  const responses = [{ error: "authorization_pending" }, { error: "slow_down" }, { access_token: "tok" }];
  let n = 0;
  __setRequestUrlHandler((p) => {
    calls.push(p);
    return res(200, responses[Math.min(n++, responses.length - 1)]);
  });
  const delays: number[] = [];
  const token = await pollForToken("dev", 5, 900, async (ms) => {
    delays.push(ms);
  });
  expect(token).toBe("tok");
  expect(delays).toEqual([5000, 5000, 10000]);
  const body = JSON.parse(calls[0].body as string);
  expect(body).toMatchObject({
    client_id: CLIENT_ID,
    device_code: "dev",
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
  });
});

it("pollForToken rejects on expired_token", async () => {
  __setRequestUrlHandler(() => res(200, { error: "expired_token" }));
  await expect(pollForToken("dev", 1, 900, async () => {})).rejects.toThrow(/expired/i);
});

it("pollForToken rejects on access_denied", async () => {
  __setRequestUrlHandler(() => res(200, { error: "access_denied" }));
  await expect(pollForToken("dev", 1, 900, async () => {})).rejects.toThrow(/denied/i);
});

it("pollForToken continues after transient requestUrl failures", async () => {
  let polls = 0;
  __setRequestUrlHandler(() => {
    polls++;
    if (polls === 1) throw new Error("Unable to resolve host github.com");
    return res(200, { access_token: "tok" });
  });
  const token = await pollForToken("dev", 1, 900, async () => {});
  expect(token).toBe("tok");
  expect(polls).toBe(2);
});

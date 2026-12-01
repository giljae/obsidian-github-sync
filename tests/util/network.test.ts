import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isTransientNetworkError, withTransientRetry } from "../../src/util/network";

describe("isTransientNetworkError", () => {
  it("recognizes Android UnknownHost messages", () => {
    const err = new Error(
      'Request Failed. UnknownHostException: Unable to resolve host "api.github.com": No address associated with hostname'
    );
    expect(isTransientNetworkError(err)).toBe(true);
  });

  it("does not treat auth failures as transient", () => {
    expect(isTransientNetworkError(new Error("GitHub API error 401: Bad credentials"))).toBe(false);
  });

});

describe("withTransientRetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("succeeds after transient failures", async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n++;
      if (n < 3) {
        throw new Error("Unable to resolve host api.github.com");
      }
      return "ok";
    });

    const promise = withTransientRetry(fn, { delaysMs: [10, 20] });
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("stops on non-transient errors", async () => {
    const fn = vi.fn(async () => {
      throw new Error("GitHub API error 403: forbidden");
    });
    await expect(withTransientRetry(fn, { delaysMs: [10] })).rejects.toThrow(/403/);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
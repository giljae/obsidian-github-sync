import { describe, it, expect } from "vitest";
import { decideReconcileAction } from "../../src/util/reconcile";

const base = { alreadyInitialized: false, repoExists: true, repoIsEmpty: false, vaultHasFiles: true };

describe("decideReconcileAction", () => {
  it("reconnects when already initialised", () => {
    expect(decideReconcileAction({ ...base, alreadyInitialized: true })).toBe("reconnect");
  });
  it("init+push for a new repo", () => {
    expect(decideReconcileAction({ ...base, repoExists: false })).toBe("init-push");
  });
  it("init+push for an empty repo", () => {
    expect(decideReconcileAction({ ...base, repoIsEmpty: true })).toBe("init-push");
  });
  it("clones a populated repo into an empty vault", () => {
    expect(decideReconcileAction({ ...base, vaultHasFiles: false })).toBe("clone");
  });
  it("blocks when both sides have content (never overwrite)", () => {
    expect(decideReconcileAction(base)).toBe("block");
  });
});

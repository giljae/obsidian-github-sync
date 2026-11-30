import { describe, it, expect } from "vitest";
import { decideReconcileAction } from "../../src/util/reconcile";

describe("decideReconcileAction", () => {
  it("reconnects when already initialised", () => {
    expect(
      decideReconcileAction({ alreadyInitialized: true, repoHasBranch: true })
    ).toBe("reconnect");
  });
  it("pushes the vault when the repository has no branch yet", () => {
    expect(
      decideReconcileAction({ alreadyInitialized: false, repoHasBranch: false })
    ).toBe("init-push");
  });
  it("adopts a populated repository", () => {
    expect(
      decideReconcileAction({ alreadyInitialized: false, repoHasBranch: true })
    ).toBe("adopt");
  });
});

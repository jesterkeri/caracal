// Codex sign-in R4 (REVISE, one P2): signOutEverywhere read a rejected session-ending promise as a failure only when its
// reason was truthy, so a rejection with undefined, null, false, 0 or "" resolved and the page said "signed out" while the
// session could remain. settleWithin did the same for a rejected auth.signOut(): its falsy reason became { error: <falsy> },
// read as success. A rejection is now a failure whatever its reason.
// Real: lib/auth/wallet-binding.ts (signOutEverywhere, endSupabaseSession). Faked: the Supabase auth client and the store.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGN_OUT_FAILED, endSupabaseSession, signOutEverywhere } from "../src/lib/auth/wallet-binding";

afterEach(() => vi.restoreAllMocks());

const FALSY: [string, unknown][] = [
  ["undefined", undefined],
  ["null", null],
  ["false", false],
  ["0", 0],
  ['""', ""],
];
const store = { getItem: () => null, setItem() {}, removeItem() {} };
const kit = { disconnect: async () => {} };
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("Codex sign-in R4: a rejected sign-out is never reported as done", () => {
  it.each(FALSY)("the session-ending step rejects with %s: signOutEverywhere rejects with the fixed words", async (_n, reason) => {
    quiet();
    const thrown = await signOutEverywhere(store, kit, () => Promise.reject(reason)).catch((e: unknown) => e);
    expect((thrown as Error | undefined)?.message).toBe(SIGN_OUT_FAILED);
  });

  it.each(FALSY)("both auth.signOut calls reject with %s and the session stays: the sign-out fails", async (_n, reason) => {
    quiet();
    const auth = { signOut: () => Promise.reject(reason), getSession: async () => ({ data: { session: {} } }) };
    const thrown = await signOutEverywhere(store, kit, () => endSupabaseSession(auth)).catch((e: unknown) => e);
    expect((thrown as Error | undefined)?.message).toBe(SIGN_OUT_FAILED);
  });

  it.each(FALSY)("the revoke rejects with %s: the local sign-out still runs (the revoke is not taken as done)", async (_n, reason) => {
    quiet();
    const scopes: unknown[] = [];
    const auth = {
      signOut: (o?: { scope?: string }) => {
        scopes.push(o?.scope ?? "global");
        return o?.scope === "local" ? Promise.resolve({ error: null }) : Promise.reject(reason);
      },
      getSession: async () => ({ data: { session: null } }),
    };
    await expect(signOutEverywhere(store, kit, () => endSupabaseSession(auth))).resolves.toBeUndefined();
    expect(scopes).toEqual(["global", "local"]);
  });

  it("the session check rejects with undefined: the sign-out fails, since the session may remain", async () => {
    quiet();
    const auth = { signOut: async () => ({ error: new Error("offline") }), getSession: () => Promise.reject(undefined) };
    const thrown = await signOutEverywhere(store, kit, () => endSupabaseSession(auth)).catch((e: unknown) => e);
    expect((thrown as Error | undefined)?.message).toBe(SIGN_OUT_FAILED);
  });

  it("control: a sign-out that works resolves", async () => {
    const auth = { signOut: async () => ({ error: null }), getSession: async () => ({ data: { session: null } }) };
    await expect(signOutEverywhere(store, kit, () => endSupabaseSession(auth))).resolves.toBeUndefined();
  });

  it("control: endSession resolving with nothing (no error) resolves", async () => {
    await expect(signOutEverywhere(store, kit, async () => undefined)).resolves.toBeUndefined();
  });
});

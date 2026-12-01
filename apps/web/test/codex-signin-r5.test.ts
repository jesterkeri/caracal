// Codex sign-in R5 (REVISE, one P2, outside the diff): after both sign-outs failed, endSupabaseSession checked only
// whether getSession() returned a session and ignored its error, so { data: { session: null }, error } (which auth-js
// can answer after a failed refresh while the session stays stored) was taken as signed out and the page said so.
// An error from that lookup now fails the sign-out, as readSignInState already counts it unverified.
// Real: lib/auth/wallet-binding.ts (signOutEverywhere, endSupabaseSession). Faked: the Supabase auth client and the store.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGN_OUT_FAILED, endSupabaseSession, signOutEverywhere } from "../src/lib/auth/wallet-binding";

afterEach(() => vi.restoreAllMocks());

const store = { getItem: () => null, setItem() {}, removeItem() {} };
const kit = { disconnect: async () => {} };
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
const offline = async () => ({ error: new Error("offline") });

describe("Codex sign-in R5: a session lookup that answers with an error is not a finished sign-out", () => {
  it("both sign-outs fail and getSession answers { session: null, error }: the sign-out fails", async () => {
    quiet();
    const auth = { signOut: offline, getSession: async () => ({ data: { session: null }, error: new Error("refresh failed") }) };
    const thrown = await signOutEverywhere(store, kit, () => endSupabaseSession(auth)).catch((e: unknown) => e);
    expect((thrown as Error | undefined)?.message).toBe(SIGN_OUT_FAILED);
  });

  it("the revoke fails, the local sign-out answers, and getSession answers { session: null, error }: the sign-out fails", async () => {
    quiet();
    const auth = {
      signOut: async (o?: { scope?: string }) => ({ error: o?.scope === "local" ? null : new Error("offline") }),
      getSession: async () => ({ data: { session: null }, error: { name: "AuthRetryableFetchError", status: 0 } }),
    };
    const thrown = await signOutEverywhere(store, kit, () => endSupabaseSession(auth)).catch((e: unknown) => e);
    expect((thrown as Error | undefined)?.message).toBe(SIGN_OUT_FAILED);
  });

  it("control: both sign-outs fail and getSession answers { session: null, error: null }: the session is gone, the sign-out is done", async () => {
    quiet();
    const auth = { signOut: offline, getSession: async () => ({ data: { session: null }, error: null }) };
    await expect(signOutEverywhere(store, kit, () => endSupabaseSession(auth))).resolves.toBeUndefined();
  });

  it("control: the revoke works: getSession is not asked and the sign-out is done", async () => {
    const getSession = vi.fn(async () => ({ data: { session: null }, error: new Error("unused") }));
    const auth = { signOut: async () => ({ error: null }), getSession };
    await expect(signOutEverywhere(store, kit, () => endSupabaseSession(auth))).resolves.toBeUndefined();
    expect(getSession).not.toHaveBeenCalled();
  });
});

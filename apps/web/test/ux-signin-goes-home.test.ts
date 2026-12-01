// A signed-in person whose wallet is saved in this browser for their account is sent to Home from /signin. A signed-out
// person keeps the sign-in page, and a signed-in person with no wallet here keeps today's page (Go to your wallet).
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
const USER = { id: "11111111-1111-4111-8111-111111111111", email: "a@x.ng" };
const verifiedAuth = { getUser: async () => ({ data: { user: USER }, error: null }), getSession: async () => ({ data: { session: {} } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };
const signedOutAuth = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };

async function open(auth: unknown, stored: Record<string, string>) {
  const effects: (() => unknown)[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return { ...actual, default: actual, useState: (init: unknown) => [init, () => {}], useEffect: (fn: () => unknown) => void effects.push(fn) };
  });
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "x", getKit: () => Promise.resolve({ disconnect: async () => {}, connectWallet: async () => ({ contractId: "CSAVED" }) }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const replace = vi.fn();
  const removed: string[] = [];
  vi.stubGlobal("history", { replaceState() {} });
  vi.stubGlobal("window", {
    location: { replace, reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search: "", hash: "" },
    localStorage: { getItem: (k: string) => stored[k] ?? null, setItem() {}, removeItem: (k: string) => void removed.push(k) },
  });
  const mod = await import("../src/app/signin/page");
  mod.default();
  effects.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 20));
  return { replace, removed };
}

describe("sign-in page for someone who is signed in", () => {
  it("with a wallet saved here for this account, goes to Home and forgets nothing", async () => {
    const p = await open(verifiedAuth, { "caracal.walletOwner": USER.id });
    expect(p.replace).toHaveBeenCalledWith("/home");
    expect(p.removed).toEqual([]);
  });
  it("with no wallet here, stays (Go to your wallet)", async () => {
    const p = await open(verifiedAuth, {});
    expect(p.replace).not.toHaveBeenCalled();
  });
  it("with a wallet saved here for another account, stays", async () => {
    const p = await open(verifiedAuth, { "caracal.walletOwner": "22222222-2222-4222-8222-222222222222" });
    expect(p.replace).not.toHaveBeenCalled();
  });
  it("signed out, stays on sign in", async () => {
    const p = await open(signedOutAuth, { "caracal.walletOwner": USER.id });
    expect(p.replace).not.toHaveBeenCalled();
  });
});

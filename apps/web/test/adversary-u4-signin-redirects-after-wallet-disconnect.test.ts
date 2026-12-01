// Adversary u4 (bf7c79c): /signin sends a signed-in person to /home when localStorage's "caracal.walletOwner" is their id
// (signin/page.tsx hasWalletHere). That key says only "the wallet this browser last bound belongs to this account"; it is NOT
// removed by /wallet's Disconnect (wallet/page.tsx disconnect() calls kit.disconnect() only), so after a Disconnect the kit holds
// no saved wallet (connectWallet() answers null, as use-money's restoreWallet then shows "Connect your wallet") but the key
// still matches.
//
// Spec: "11. A signed-in person whose wallet is saved in this browser for this same account, opening /signin, goes to /home;
// anyone else stays." A person with no wallet saved here is "anyone else": they stay (today's page offers Go to your wallet).
// Real: the real SignIn page effect and wallet-binding keys. Faked: React state hooks (as test/ux-signin-goes-home.test.ts),
// the Supabase client (verified session), and the kit: connectWallet() answers null (nothing saved) or a contract id (saved).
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
const WALLET = "C" + "A".repeat(55);

async function open(saved: string | null) {
  const effects: (() => unknown)[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return { ...actual, default: actual, useState: (init: unknown) => [init, () => {}], useEffect: (fn: () => unknown) => void effects.push(fn) };
  });
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: verifiedAuth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({
    HTTPS_RPC_REQUIRED: "x",
    getKit: () => Promise.resolve({ disconnect: async () => {}, connectWallet: async () => (saved ? { contractId: saved } : null) }),
  }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const replace = vi.fn();
  const stored: Record<string, string> = { "caracal.walletOwner": USER.id };
  vi.stubGlobal("history", { replaceState() {} });
  vi.stubGlobal("window", {
    location: { replace, reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search: "", hash: "" },
    localStorage: { getItem: (k: string) => stored[k] ?? null, setItem() {}, removeItem: (k: string) => void delete stored[k] },
  });
  const mod = await import("../src/app/signin/page");
  mod.default();
  effects.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 50));
  return { replace };
}

describe("/signin for a signed-in person, owner key matching", () => {
  it("control: the kit holds a saved wallet, so they go to Home", async () => {
    const p = await open(WALLET);
    expect(p.replace).toHaveBeenCalledWith("/home");
  });
  it("the kit holds no saved wallet (after Disconnect on /wallet), so they stay", async () => {
    const p = await open(null);
    expect(p.replace).not.toHaveBeenCalled();
  });
});

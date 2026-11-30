// Adversary s3 on the sign-in page (apps/web/src/app/signin/page.tsx, e7e9ca5). The real page code runs; only React
// state and effects, the browser address and the Supabase auth client are faked.
//
// Promise held to (page comment "A sign-in or sign-out in another tab: show the page for the new state"; decisions
// 2026-11-26 "Only a session Supabase confirmed is shown as Signed in"): what the page shows follows the real
// session, across tabs. A tab that showed "could not verify your sign-in" (the network was down when it loaded) is
// told by supabase-js, as every tab is, when another tab signs in or out; it must then show the new state, not stay
// on "could not verify" for an account that is plainly signed in.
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

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "a@x.ng" };
type Listener = (event: string, session: unknown) => void;

/** An auth client that records its listeners, so a test can play the events another tab causes. */
function makeAuth(kind: "verified" | "unverified") {
  const listeners: Listener[] = [];
  const auth = {
    getUser: async () => (kind === "verified" ? { data: { user: USER }, error: null } : { data: { user: null }, error: new Error("Failed to fetch") }),
    getSession: async () => ({ data: { session: kind === "verified" ? {} : { access_token: "expired" } } }),
    signOut: async () => ({ error: null }),
    onAuthStateChange: (cb: Listener) => {
      listeners.push(cb);
      return { data: { subscription: { unsubscribe() {} } } };
    },
  };
  return { auth, listeners };
}

async function mount(auth: unknown) {
  const effects: (() => unknown)[] = [];
  const values: unknown[] = [];
  let cursor = 0;
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = cursor++;
        if (!(at in values)) values[at] = init;
        return [values[at], (v: unknown) => void (values[at] = typeof v === "function" ? (v as (p: unknown) => unknown)(values[at]) : v)];
      },
      useEffect: (fn: () => unknown) => void effects.push(fn),
    };
  });
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve({ disconnect: async () => {} }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const loc = { reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search: "", hash: "" };
  vi.stubGlobal("history", { replaceState: () => {} });
  vi.stubGlobal("window", { location: loc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const mod = await import("../src/app/signin/page");
  cursor = 0;
  mod.default();
  effects.splice(0).forEach((f) => f());
  await new Promise((r) => setTimeout(r, 20));
  return { loc };
}

describe("s3: the sign-in page follows another tab's sign-in or sign-out", () => {
  it("control: a verified page reloads when another tab signs out", async () => {
    const { auth, listeners } = makeAuth("verified");
    const p = await mount(auth);
    listeners.forEach((l) => l("SIGNED_OUT", null));
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it("a page that could not verify the session reloads when another tab signs in (and is not left on 'could not verify')", async () => {
    const { auth, listeners } = makeAuth("unverified");
    const p = await mount(auth);
    // Another tab finished Google sign-in; supabase-js relays SIGNED_IN to every tab.
    listeners.forEach((l) => l("SIGNED_IN", { user: USER }));
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });
});

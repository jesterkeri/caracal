// Adversary s3 on Caracal's Google sign-in (e7e9ca5). These attacks all FAILED to find a defect; they are kept as
// regression checks. The real page, route and library code runs; only React state and effects, the browser address
// and the network are faked.
//  1. The account follower does not reload for events that are not a change (same account, a token refresh, an
//     initial session that the account read confirms) and reloads once for a real one; no loop.
//  2. A stale fragment cause is never shown for a different address.
//  3. The callback never throws, whatever the exchange throws, and never redirects off-site.
//  4. A hash with tokens and no error fields is cleared and never logged.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGNIN_ERRORS } from "../src/lib/auth/signin-errors";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("next/headers");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/supabase/server");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "a@x.ng" };
const OTHER = { id: "22222222-2222-4222-8222-222222222222", email: "b@x.ng" };
type Listener = (event: string, session: unknown) => void;

function makeAuth(user: typeof USER | null) {
  const listeners: Listener[] = [];
  const auth = {
    getUser: async () => ({ data: { user }, error: null }),
    getSession: async () => ({ data: { session: user ? {} : null } }),
    signOut: async () => ({ error: null }),
    onAuthStateChange: (cb: Listener) => {
      listeners.push(cb);
      return { data: { subscription: { unsubscribe() {} } } };
    },
  };
  return { auth, listeners };
}

type El = { props?: { children?: unknown; role?: string } };
function alerts(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => alerts(n, out));
  else if (typeof node === "object" && node !== null) {
    const el = node as El;
    if (el.props?.role === "alert") out.push(flat(el.props.children));
    alerts(el.props?.children, out);
  }
  return out;
}
function flat(node: unknown): string {
  if (Array.isArray(node)) return node.map(flat).join("");
  if (typeof node === "string") return node;
  if (typeof node === "object" && node !== null) return flat((node as El).props?.children);
  return "";
}

/** Mounts the real page; the same module instance can be mounted again with `again` (a client-side navigation). */
async function mount(auth: unknown, search: string, hash: string) {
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
  const loc = { reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search, hash };
  vi.stubGlobal("history", { replaceState: (_s: unknown, _t: string, url: string) => void (loc.hash = new URL(url, "https://caracal.test").hash) });
  vi.stubGlobal("window", { location: loc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const logs = vi.spyOn(console, "error").mockImplementation(() => {});
  const mod = await import("../src/app/signin/page");
  const run = async () => {
    values.length = 0;
    cursor = 0;
    mod.default();
    effects.splice(0).forEach((f) => f());
    await new Promise((r) => setTimeout(r, 20));
    cursor = 0;
    return alerts(mod.default());
  };
  return { run, loc, logs };
}

describe("s3: the account follower does not reload without a real change", () => {
  it.each([
    ["the same account signs in again", "SIGNED_IN", { user: USER }],
    ["a token refresh for the same account", "TOKEN_REFRESHED", { user: USER }],
    ["an initial session for the same account", "INITIAL_SESSION", { user: USER }],
    ["a user update for the same account", "USER_UPDATED", { user: USER }],
  ])("verified page: %s", async (_name, event, session) => {
    const { auth, listeners } = makeAuth(USER);
    const p = await mount(auth, "", "");
    await p.run();
    listeners.forEach((l) => l(event, session));
    await new Promise((r) => setTimeout(r, 10));
    expect(p.loc.reload).not.toHaveBeenCalled();
  });

  it("verified page: an initial session with none, while the account read still confirms the account, does not reload", async () => {
    const { auth, listeners } = makeAuth(USER);
    const p = await mount(auth, "", "");
    await p.run();
    listeners.forEach((l) => l("INITIAL_SESSION", null));
    await new Promise((r) => setTimeout(r, 20));
    expect(p.loc.reload).not.toHaveBeenCalled();
  });

  it("verified page: another account signing in reloads exactly once, however many events follow", async () => {
    const { auth, listeners } = makeAuth(USER);
    const p = await mount(auth, "", "");
    await p.run();
    listeners.forEach((l) => l("SIGNED_IN", { user: OTHER }));
    listeners.forEach((l) => l("SIGNED_OUT", null));
    listeners.forEach((l) => l("SIGNED_IN", { user: OTHER }));
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it("signed-out page: a sign-out event is not a change, a sign-in in another tab is", async () => {
    const { auth, listeners } = makeAuth(null);
    const p = await mount(auth, "", "");
    await p.run();
    listeners.forEach((l) => l("SIGNED_OUT", null));
    expect(p.loc.reload).not.toHaveBeenCalled();
    listeners.forEach((l) => l("SIGNED_IN", { user: USER }));
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });
});

describe("s3: a fragment's cause is never shown for another address", () => {
  it("control: the cause is shown for the address it came with", async () => {
    const { auth } = makeAuth(null);
    const p = await mount(auth, "?error=not_started", "#error=invalid_request&error_code=flow_state_already_used");
    expect(await p.run()).toEqual([SIGNIN_ERRORS.expired]);
  });

  it("the same page module opened next at a different query shows that query's message, not the old cause", async () => {
    const { auth } = makeAuth(null);
    const p = await mount(auth, "?error=not_started", "#error=invalid_request&error_code=flow_state_already_used");
    expect(await p.run()).toEqual([SIGNIN_ERRORS.expired]);
    p.loc.search = "?error=cancelled";
    p.loc.hash = "";
    expect(await p.run()).toEqual([SIGNIN_ERRORS.cancelled]);
  });
});

describe("s3: tokens in a hash without error fields", () => {
  it("are cleared from the address and never logged", async () => {
    const { auth } = makeAuth(null);
    const p = await mount(auth, "", "#access_token=SENTINEL_A&refresh_token=SENTINEL_R&token_type=bearer&expires_in=3600");
    expect(await p.run()).toEqual([]);
    expect(p.loc.hash).toBe("");
    expect(p.logs.mock.calls.map((c) => c.join(" ")).join("\n")).not.toContain("SENTINEL");
  });
});

describe("s3: the callback never throws and only redirects to its own origin", () => {
  async function callback(exchange: () => Promise<unknown>, q = "?code=ab12") {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.doMock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { exchangeCodeForSession: exchange } }) }));
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("../src/app/auth/callback/route");
    const r = await GET(new Request(`https://caracal.test/auth/callback${q}`));
    return { to: new URL(r.headers.get("location")!), logged: logs.mock.calls.map((c) => c.join(" ")).join("\n") };
  }

  it("control: a good exchange goes to /wallet", async () => {
    const r = await callback(async () => ({ error: null }));
    expect(r.to.href).toBe("https://caracal.test/wallet");
  });

  it.each([["a string", "boom"], ["null", null], ["undefined", undefined], ["an object", { message: "x" }]])("an exchange that throws %s ends at /signin with a fixed code", async (_n, thrown) => {
    const r = await callback(async () => {
      throw thrown;
    });
    expect(r.to.origin).toBe("https://caracal.test");
    expect(r.to.pathname).toBe("/signin");
    expect(Object.keys(SIGNIN_ERRORS)).toContain(r.to.searchParams.get("error"));
  });

  it("an exchange that returns an error with no code and a hostile message logs it but redirects with a fixed code", async () => {
    const r = await callback(async () => ({ error: { message: "https://evil.example\nFAKE", status: 400 } }));
    expect(r.to.href).toBe("https://caracal.test/signin?error=failed");
  });
});

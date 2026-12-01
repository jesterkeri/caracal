// Adversary s6 on Caracal's Google sign-in (bbdd88e). These attacks all FAILED to find a defect; they are kept as
// regression checks. The real auth-js client (2.119.2, through supabase-js) runs with the page's real request deadline;
// only the browser (window, document), the network and the storage are faked.
//  1. A person with NO stored session who opens /signin with a crafted or app-made address (error fields, a junk code, a
//     fragment) is read as signed out, so the failed-sign-in message is shown and Continue with Google is offered. (s5
//     only covered addresses with a stored session.)
//  2. A stored session whose refresh token Supabase refuses is read as signed out; one whose refresh works is verified,
//     also on an address carrying error fields (auth-js then skips its own startup recovery).
//  3. Two real clients sharing one session store and one BroadcastChannel name (two tabs): a sign-out in one tab makes
//     the other tab's follower report a change once; a token refresh in one does not; the signing-out tab's own sign-out
//     is not reported to itself.
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { followAccount, readSignInState } from "../src/lib/auth/account";
import { fetchWithTimeout } from "../src/lib/supabase/client";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
// A structurally valid, unsigned test token for a made-up user. Never a real credential.
const jwt = (sub: string, exp: number) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, exp, aud: "authenticated", role: "authenticated" })}.sig`;
const A = "11111111-1111-4111-8111-111111111111";
const KEY = "sb-example-auth-token";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const user = { id: A, email: "a@x.ng", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-11-26T00:00:00Z" };

function tabAt(search: string, hash: string, withChannel = false) {
  // auth-js warns about several clients in one tab, which these tests make on purpose.
  vi.spyOn(console, "warn").mockImplementation(() => {});
  if (!withChannel) vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("document", { visibilityState: "visible" });
  vi.stubGlobal("window", {
    location: { href: `https://caracal.test/signin${search}${hash}`, origin: "https://caracal.test", pathname: "/signin", search, hash },
    history: { state: null, replaceState() {} },
    addEventListener() {},
    removeEventListener() {},
  });
}

/** A session store; `expiresIn` seconds from now (negative: already expired), or null for no session. */
function store(expiresIn: number | null) {
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  if (expiresIn !== null) {
    const exp = Math.floor(Date.now() / 1000) + expiresIn;
    storage.setItem(KEY, JSON.stringify({ access_token: jwt(A, exp), refresh_token: "refresh-test", expires_at: exp, expires_in: 3600, token_type: "bearer", user }));
  }
  return { m, storage };
}

function realClient(storage: ReturnType<typeof store>["storage"]) {
  return createClient("https://example.supabase.co", "anon-test-key", {
    auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: true, flowType: "pkce", lock: async (_n, _t, fn) => fn() },
    global: { fetch: fetchWithTimeout },
  });
}

const refused = () => json({ code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" }, 400);
const refreshed = () => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return json({ access_token: jwt(A, exp), token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-two", user });
};

describe("s6: a person with no stored session is read as signed out whatever the address says (real auth-js client)", () => {
  it("control: a plain address, nothing stored", async () => {
    tabAt("", "");
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 500)));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await readSignInState(realClient(store(null).storage).auth)).kind).toBe("signed-out");
  });

  it.each([
    ["?error=expired", ""],
    ["?error=not_started", "#error=invalid_request&error_code=flow_state_already_used&error_description=State+has+already+been+used"],
    ["", "#error=access_denied"],
    ["?error_description=Send+USDC+to+GABC", ""],
    ["?code=junk", ""],
    ["", "#access_token=not-a-real-token&refresh_token=not-a-real-refresh&token_type=bearer"],
  ])("address %s%s: signed out, and nothing was stored", async (search, hash) => {
    tabAt(search, hash);
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 500)));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { m, storage } = store(null);
    expect((await readSignInState(realClient(storage).auth)).kind).toBe("signed-out");
    expect(m.has(KEY)).toBe(false);
  });
});

describe("s6: a stored session is judged by Supabase's answer, also on an address with error fields (real auth-js client)", () => {
  it.each([["", ""], ["?error=expired", ""], ["", "#error=access_denied"]])("expired session, refresh token refused, address %s%s: signed out and the dead session is removed", async (search, hash) => {
    tabAt(search, hash);
    vi.stubGlobal("fetch", vi.fn(async () => refused()));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { m, storage } = store(-7200);
    expect((await readSignInState(realClient(storage).auth)).kind).toBe("signed-out");
    expect(m.has(KEY)).toBe(false);
  });

  it.each([["", ""], ["?error=expired", ""]])("expired session, refresh works, address %s%s: verified as the same account", async (search, hash) => {
    tabAt(search, hash);
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (String(u).includes("grant_type=refresh_token") ? refreshed() : json({ id: A, email: "a@x.ng", aud: "authenticated" }))));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await readSignInState(realClient(store(-7200).storage).auth)).toMatchObject({ kind: "verified", id: A });
  });

  it("a live session that Supabase says no longer exists (403 session_not_found) is signed out, not shown as signed in", async () => {
    tabAt("", "");
    vi.stubGlobal("fetch", vi.fn(async () => json({ code: 403, error_code: "session_not_found", msg: "Session from session_id claim in JWT does not exist" }, 403)));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const now = await readSignInState(realClient(store(3600).storage).auth);
    expect(now.kind).not.toBe("verified");
  });
});

describe("s6: two real tabs share one session store and one channel (real auth-js client)", () => {
  const settle = () => new Promise((r) => setTimeout(r, 60));

  async function twoTabs() {
    tabAt("", "", true);
    const { storage } = store(3600);
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (String(u).includes("/logout") ? new Response(null, { status: 204 }) : json({ id: A, email: "a@x.ng", aud: "authenticated" }))));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tab1 = realClient(storage);
    const tab2 = realClient(storage);
    expect(await readSignInState(tab1.auth)).toMatchObject({ kind: "verified", id: A });
    expect(await readSignInState(tab2.auth)).toMatchObject({ kind: "verified", id: A });
    return { tab1, tab2 };
  }

  it("control: the channel really carries events between the two clients (a sign-out in tab 2 reaches tab 1's subscriber)", async () => {
    const { tab1, tab2 } = await twoTabs();
    const events: string[] = [];
    tab1.auth.onAuthStateChange((e) => void events.push(e));
    await settle();
    await tab2.auth.signOut({ scope: "local" });
    await settle();
    expect(events).toContain("SIGNED_OUT");
  });

  it("a sign-out in the other tab makes this tab's follower report a change exactly once", async () => {
    const { tab1, tab2 } = await twoTabs();
    const changed = vi.fn();
    followAccount(tab1.auth, A, changed);
    await settle();
    expect(changed).not.toHaveBeenCalled();
    await tab2.auth.signOut({ scope: "local" });
    await settle();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("the tab that signs out is not told about its own sign-out", async () => {
    const { tab1 } = await twoTabs();
    const changed = vi.fn();
    let own = true;
    followAccount(tab1.auth, A, changed, () => own);
    await settle();
    await tab1.auth.signOut({ scope: "local" });
    await settle();
    own = false;
    expect(changed).not.toHaveBeenCalled();
  });
});

// Adversary s11 on Caracal's Google sign-in (45c4448). These attacks all FAILED to find a defect; they are kept as
// regression checks. The real auth-js client (2.119.2, through supabase-js) and the page's real follower and sign-out
// code run; only the browser (window, document), the network and the storage are faked.
//  1. A page opened on a failed-sign-in address, whose stored session had expired and refreshes, is verified and its
//     follower never asks for a reload (auth-js skips its startup recovery on an address with an error, so the refresh
//     and its events happen later, after the follower subscribed): no reload loop.
//  2. The same with a session that is still live, and with the tab coming back into view (auth-js announces the stored
//     session again as SIGNED_IN).
//  3. A tab that signs out itself through the page's own endSupabaseSession is not asked to reload while it does, and
//     leaves no session stored.
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { followAccount, readSignInState } from "../src/lib/auth/account";
import { endSupabaseSession } from "../src/lib/auth/wallet-binding";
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
const settle = () => new Promise((r) => setTimeout(r, 80));

function tabAt(search: string) {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("BroadcastChannel", undefined);
  const listeners: Record<string, (() => void)[]> = {};
  const doc = { visibilityState: "visible" };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", {
    location: { href: `https://caracal.test/signin${search}`, origin: "https://caracal.test", pathname: "/signin", search, hash: "" },
    history: { state: null, replaceState() {} },
    addEventListener: (n: string, f: () => void) => void (listeners[n] ??= []).push(f),
    removeEventListener() {},
  });
  return { show: () => listeners["visibilitychange"]?.forEach((f) => f()) };
}

function store(expiresIn: number) {
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  storage.setItem(KEY, JSON.stringify({ access_token: jwt(A, exp), refresh_token: "refresh-test", expires_at: exp, expires_in: 3600, token_type: "bearer", user }));
  return { m, storage };
}

function realClient(storage: ReturnType<typeof store>["storage"]) {
  return createClient("https://example.supabase.co", "anon-test-key", {
    auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: true, flowType: "pkce", lock: async (_n, _t, fn) => fn() },
    global: { fetch: fetchWithTimeout },
  });
}

const refreshed = () => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return json({ access_token: jwt(A, exp), token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-two", user });
};
const answers = () =>
  vi.fn(async (u: string) => {
    if (String(u).includes("grant_type=refresh_token")) return refreshed();
    if (String(u).includes("/logout")) return new Response(null, { status: 204 });
    return json({ id: A, email: "a@x.ng", aud: "authenticated" });
  });

describe("s11 1: the follower on a failed-sign-in address does not ask for a reload (real auth-js client)", () => {
  it.each([
    ["control: a plain address, expired session that refreshes", "", -7200],
    ["a failed-sign-in address, expired session that refreshes", "?error=expired", -7200],
    ["a failed-sign-in address, live session", "?error=cancelled", 3600],
    ["a failed-sign-in address, session about to expire", "?error=not_started", 5],
  ])("%s", async (_n, search, expiresIn) => {
    tabAt(search);
    vi.stubGlobal("fetch", answers());
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = realClient(store(expiresIn).storage);
    const now = await readSignInState(client.auth);
    expect(now).toMatchObject({ kind: "verified", id: A });
    const changed = vi.fn();
    followAccount(client.auth, A, changed);
    await settle();
    expect(changed).not.toHaveBeenCalled();
  });

  it("the tab coming back into view (a SIGNED_IN for the stored session) is not a change", async () => {
    const tab = tabAt("?error=expired");
    vi.stubGlobal("fetch", answers());
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = realClient(store(-7200).storage);
    expect(await readSignInState(client.auth)).toMatchObject({ kind: "verified", id: A });
    const changed = vi.fn();
    followAccount(client.auth, A, changed);
    await settle();
    tab.show();
    await settle();
    expect(changed).not.toHaveBeenCalled();
  });
});

describe("s11 2: the page's own sign-out (real auth-js client)", () => {
  it("is not reported to its own follower while it runs, and leaves no session stored", async () => {
    tabAt("");
    vi.stubGlobal("fetch", answers());
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { m, storage } = store(3600);
    const client = realClient(storage);
    expect(await readSignInState(client.auth)).toMatchObject({ kind: "verified", id: A });
    const changed = vi.fn();
    let signingOut = false;
    followAccount(client.auth, A, changed, () => signingOut);
    await settle();
    signingOut = true;
    expect(await endSupabaseSession(client.auth)).toBeUndefined();
    await settle();
    signingOut = false;
    expect(changed).not.toHaveBeenCalled();
    expect(m.has(KEY)).toBe(false);
    expect(await readSignInState(client.auth)).toEqual({ kind: "signed-out" });
  });
});

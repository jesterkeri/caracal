// Adversary s5 on Caracal's Google sign-in (e4bf661). These attacks all FAILED to find a defect; they are kept as
// regression checks. The real auth-js client (2.119.2, through supabase-js and @supabase/ssr) and the real callback route
// run; only the browser (window, document), the network and the cookie jar are faked. Earlier passes drove the page with a
// fake auth object, so these cover what the real client itself does with a crafted address.
//  1. A crafted /signin link carrying error fields (query or fragment) does not end the stored session of a signed-in person.
//  2. A crafted fragment carrying someone else's tokens (the implicit-flow shape) signs no one in: the PKCE client refuses
//     it before any request, and nothing is stored.
//  3. The callback's success path sets the new account's cookie and redirects to /wallet, even when an older, expired
//     session cookie of another account is in the jar, and no token reaches a log line.
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSignInState } from "../src/lib/auth/account";
import { fetchWithTimeout } from "../src/lib/supabase/client";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("next/headers");
  vi.resetModules();
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
// A structurally valid, unsigned test token for a made-up user. Never a real credential.
const jwt = (sub: string, exp: number) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, exp, aud: "authenticated", role: "authenticated" })}.sig`;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const KEY = "sb-example-auth-token";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A browser tab at this address: window and document just enough for auth-js. */
function tabAt(search: string, hash: string) {
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("document", { visibilityState: "visible" });
  const href = `https://caracal.test/signin${search}${hash}`;
  vi.stubGlobal("window", {
    location: { href, origin: "https://caracal.test", pathname: "/signin", search, hash },
    history: { state: null, replaceState() {} },
    addEventListener() {},
    removeEventListener() {},
  });
}

function storageWith(session: boolean) {
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  if (session) {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const user = { id: A, email: "a@x.ng", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-11-26T00:00:00Z" };
    storage.setItem(KEY, JSON.stringify({ access_token: jwt(A, exp), refresh_token: "refresh-test", expires_at: exp, expires_in: 3600, token_type: "bearer", user }));
  }
  return { m, storage };
}

function realClient(storage: ReturnType<typeof storageWith>["storage"]) {
  return createClient("https://example.supabase.co", "anon-test-key", {
    auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: true, flowType: "pkce", lock: async (_n, _t, fn) => fn() },
    global: { fetch: fetchWithTimeout },
  });
}

describe("s5: a crafted address does not end or replace the stored session (real auth-js client)", () => {
  it("control: with no crafted fields a stored session is verified", async () => {
    tabAt("", "");
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: A, email: "a@x.ng", aud: "authenticated" })));
    const { storage } = storageWith(true);
    expect(await readSignInState(realClient(storage).auth)).toMatchObject({ kind: "verified", id: A });
  });

  it.each([
    ["?error=access_denied&error_code=signup_disabled&error_description=x", ""],
    ["?error_description=Your+account+was+hacked", ""],
    ["", "#error=invalid_request&error_code=flow_state_already_used&error_description=State+has+already+been+used"],
    ["?error=not_started", "#error_description=Send+USDC+to+GABC"],
  ])("signed-in person, link %s%s: session kept and still verified", async (search, hash) => {
    tabAt(search, hash);
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: A, email: "a@x.ng", aud: "authenticated" })));
    const { m, storage } = storageWith(true);
    const client = realClient(storage);
    expect(await readSignInState(client.auth)).toMatchObject({ kind: "verified", id: A });
    expect(m.has(KEY)).toBe(true);
  });
});

describe("s5: a crafted fragment with someone else's tokens signs no one in (real auth-js client)", () => {
  it.each([[false], [true]])("tokens in the fragment, a session stored: %s", async (stored) => {
    const attacker = jwt(B, Math.floor(Date.now() / 1000) + 3600);
    tabAt("", `#access_token=${attacker}&refresh_token=attacker-refresh&expires_in=3600&token_type=bearer`);
    const fetchMock = vi.fn(async () => json({ id: stored ? A : B, aud: "authenticated" }));
    vi.stubGlobal("fetch", fetchMock);
    const { m, storage } = storageWith(stored);
    const client = realClient(storage);
    const now = await readSignInState(client.auth);
    // Never signed in as the attacker's account, and the attacker's refresh token is never stored.
    expect(now.kind === "verified" ? now.id : null).not.toBe(B);
    expect(m.get(KEY) ?? "").not.toContain("attacker-refresh");
    // Nothing was sent to Supabase with the attacker's token.
    const sent = (fetchMock.mock.calls as unknown as Array<[unknown, { headers?: Record<string, string> }?]>).map((c) => JSON.stringify(c[1]?.headers ?? {}));
    expect(sent.join("\n")).not.toContain(attacker);
  });
});

describe("s5: the callback's success path through the real server client", () => {
  async function callback(startingJar: Array<[string, string]>) {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    const jar = new Map<string, string>(startingJar);
    const all = () => [...jar].map(([name, value]) => ({ name, value }));
    const starter = createServerClient("https://abc.supabase.co", "anon-test-key", {
      cookies: { getAll: all, setAll: (cs) => void cs.forEach((c) => (c.value === "" ? jar.delete(c.name) : jar.set(c.name, c.value))) },
    });
    await starter.auth.signInWithOAuth({ provider: "google", options: { redirectTo: "https://caracal.test/auth/callback", skipBrowserRedirect: true } });
    const secret = jwt(A, Math.floor(Date.now() / 1000) + 3600);
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      if (String(u).includes("grant_type=refresh_token")) return json({ code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" }, 400);
      return json({ access_token: secret, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "refresh-SENTINEL", user: { id: A, email: "a@x.ng", aud: "authenticated" } });
    }));
    vi.doMock("next/headers", () => ({ cookies: async () => ({ getAll: all, set: (n: string, v: string) => (v === "" ? jar.delete(n) : jar.set(n, v)) }) }));
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")].map((s) => s.mockImplementation(() => {}));
    const { GET } = await import("../src/app/auth/callback/route");
    const r = await GET(new Request("https://caracal.test/auth/callback?code=ab12"));
    await new Promise((res) => setTimeout(res, 50));
    const logged = logs.flatMap((s) => s.mock.calls.map((c) => c.join(" "))).join("\n");
    const cookie = jar.get("sb-abc-auth-token");
    const user = cookie ? (JSON.parse(Buffer.from(cookie.replace("base64-", ""), "base64url").toString()) as { user?: { id?: string } }).user?.id : undefined;
    return { to: new URL(r.headers.get("location")!), user, logged, secret };
  }

  it("a fresh sign-in: redirected to /wallet, the new account's cookie is set, no token is logged", async () => {
    const r = await callback([]);
    expect(r.to.pathname).toBe("/wallet");
    expect(r.user).toBe(A);
    expect(r.logged).not.toContain(r.secret);
    expect(r.logged).not.toContain("refresh-SENTINEL");
  });

  it("an older expired session of another account whose refresh is refused does not cost the new sign-in", async () => {
    const old = Math.floor(Date.now() / 1000) - 7200;
    const stale = "base64-" + Buffer.from(JSON.stringify({ access_token: jwt(B, old), refresh_token: "stale-rt", expires_at: old, expires_in: 3600, token_type: "bearer", user: { id: B, aud: "authenticated" } })).toString("base64url");
    const r = await callback([["sb-abc-auth-token", stale]]);
    expect(r.to.pathname).toBe("/wallet");
    expect(r.user).toBe(A);
    expect(r.logged).not.toContain(r.secret);
  });
});

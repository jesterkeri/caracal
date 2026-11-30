// Adversary s9 on Caracal's Google sign-in (77e82e7). The real @supabase/ssr server client and the real callback route
// run over one shared cookie jar; only the cookie store, the network and logging are faked. A callback address that
// fails to exchange (a reloaded one whose verifier is gone, a crafted one, one Supabase refuses) must not end or damage
// the session a person already has in this browser.
import { createServerClient } from "@supabase/ssr";
import { afterEach, describe, expect, it, vi } from "vitest";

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
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const COOKIE = "sb-abc-auth-token";

function sessionCookie(expiresInSeconds: number) {
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  return "base64-" + Buffer.from(JSON.stringify({ access_token: jwt(A, exp), refresh_token: "refresh-live", expires_at: exp, expires_in: 3600, token_type: "bearer", user: { id: A, aud: "authenticated" } })).toString("base64url");
}

async function callback(opts: { jar: Map<string, string>; startFlow: boolean; search: string; token: Response | (() => Response); refresh?: () => Response }) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const jar = opts.jar;
  const all = () => [...jar].map(([name, value]) => ({ name, value }));
  if (opts.startFlow) {
    const starter = createServerClient("https://abc.supabase.co", "anon-test-key", {
      cookies: { getAll: all, setAll: (cs) => void cs.forEach((c) => (c.value === "" ? jar.delete(c.name) : jar.set(c.name, c.value))) },
    });
    await starter.auth.signInWithOAuth({ provider: "google", options: { redirectTo: "https://caracal.test/auth/callback", skipBrowserRedirect: true } });
  }
  const requests: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    requests.push(String(u));
    if (String(u).includes("grant_type=refresh_token") && opts.refresh) return opts.refresh();
    if (String(u).includes("grant_type=refresh_token")) return json({ code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" }, 400);
    return typeof opts.token === "function" ? opts.token() : opts.token.clone();
  }));
  vi.doMock("next/headers", () => ({ cookies: async () => ({ getAll: all, set: (n: string, v: string) => (v === "" ? jar.delete(n) : jar.set(n, v)) }) }));
  [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")].forEach((s) => s.mockImplementation(() => {}));
  const { GET } = await import("../src/app/auth/callback/route");
  const r = await GET(new Request(`https://caracal.test/auth/callback?${opts.search}`));
  await new Promise((res) => setTimeout(res, 50));
  return { to: new URL(r.headers.get("location")!), requests };
}

const bad = () => json({ code: 400, error_code: "bad_code_verifier", msg: "code challenge does not match previously saved code verifier" }, 400);

describe("s9: a callback that cannot exchange leaves the signed-in person's session alone (real server client)", () => {
  it("control: a live session cookie with no sign-in involved is untouched by a plain callback with no code", async () => {
    const jar = new Map([[COOKIE, sessionCookie(3600)]]);
    const r = await callback({ jar, startFlow: false, search: "", token: bad() });
    expect(r.to.pathname).toBe("/signin");
    expect(jar.get(COOKIE)).toBeDefined();
  });

  it("a reloaded callback address (no verifier left, so no exchange is possible) keeps a live session", async () => {
    const before = sessionCookie(3600);
    const jar = new Map([[COOKIE, before]]);
    const r = await callback({ jar, startFlow: false, search: "code=used-code-1", token: bad() });
    expect(r.to.pathname + r.to.search).toBe("/signin?error=expired");
    expect(jar.get(COOKIE)).toBe(before);
  });

  it("an exchange Supabase refuses (bad verifier) keeps a live session", async () => {
    const before = sessionCookie(3600);
    const jar = new Map([[COOKIE, before]]);
    const r = await callback({ jar, startFlow: true, search: "code=forged-code-1", token: bad() });
    expect(r.to.pathname + r.to.search).toBe("/signin?error=expired");
    expect(jar.get(COOKIE)).toBe(before);
  });

  it("an exchange that fails while the access token is expired and its refresh works leaves a cookie that still holds the account", async () => {
    const jar = new Map([[COOKIE, sessionCookie(-7200)]]);
    const fresh = Math.floor(Date.now() / 1000) + 3600;
    const refresh = () => json({ access_token: jwt(A, fresh), token_type: "bearer", expires_in: 3600, expires_at: fresh, refresh_token: "refresh-rotated", user: { id: A, aud: "authenticated" } });
    const r = await callback({ jar, startFlow: true, search: "code=forged-code-2", token: bad(), refresh });
    expect(r.to.pathname + r.to.search).toBe("/signin?error=expired");
    const cookie = jar.get(COOKIE);
    expect(cookie).toBeDefined();
    expect((JSON.parse(Buffer.from(cookie!.replace("base64-", ""), "base64url").toString()) as { user?: { id?: string } }).user?.id).toBe(A);
  });
});

// Adversary s7 on Caracal's Google sign-in (c345bf8). These attacks all FAILED to find a defect; they are kept as
// regression checks. Earlier passes started their Google sign-ins with @supabase/ssr's SERVER client over a cookie
// jar (codex-signin-r2) or with createClient and a plain store (s5, s6). Here the real browser client that /signin
// uses (supabaseBrowser, so its real options and real cookie storage over a faked document.cookie) starts the
// sign-ins, and the real callback route finishes them. Only the browser (window, document), next/headers' cookie
// store and the network are faked. Each "tab" is a fresh copy of the modules (a fresh createBrowserClient singleton).
//  1. Two sign-ins started by the real browser client in two tabs, then a THIRD tab opened at /signin (the real
//     readSignInState, no session): its check leaves both pending verifiers, and both sign-ins still finish, in
//     either order.
//  2. The same, with a crafted /signin?code=junk (no flow id) in the third tab: the latest verifier's legacy copy may
//     go, but both flow slots survive and both sign-ins still finish.
//  3. A crafted /signin?code=junk&sb_flow_id=<a well-formed id that names no flow> in the third tab spends nothing.
//  4. A crafted /auth/callback?code=junk (no flow id) and ?code=junk&sb_flow_id=<unknown> spend neither pending flow.
//  5. Seven sign-ins started in one browser (the ring keeps five): the two oldest end as "expired", the five newest
//     finish, and the cookie jar holds at most the ring's cookies (no cookie header growth without bound).
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("next/headers");
  vi.resetModules();
});

const URL_ = "https://abc.supabase.co";
const ORIGIN = "https://caracal.test";
const s256 = (v: string) => createHash("sha256").update(v).digest("base64url");
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
// A structurally valid, unsigned test token for a made-up user. Never a real credential.
const jwt = (sub: string) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600, aud: "authenticated", role: "authenticated" })}.sig`;

/** One browser: a cookie jar behind document.cookie, and a Supabase /token that checks PKCE as Supabase does. */
function browser() {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const jar = new Map<string, string>();
  const write = (name: string, value: string, maxAge: number | null) => (maxAge === 0 || value === "" ? jar.delete(name) : jar.set(name, value));
  let assigned: string | null = null;
  let search = "";
  const doc = {
    visibilityState: "visible",
    get cookie() {
      return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
    },
    set cookie(line: string) {
      const [pair, ...attrs] = line.split(";").map((s) => s.trim());
      const eq = pair.indexOf("=");
      const maxAge = attrs.map((a) => /^max-age=(\d+)$/i.exec(a)?.[1]).find((x) => x !== undefined);
      write(pair.slice(0, eq), pair.slice(eq + 1), maxAge === undefined ? null : Number(maxAge));
    },
  };
  const win = () => ({
    document: doc,
    location: { get href() { return `${ORIGIN}/signin${search}`; }, origin: ORIGIN, pathname: "/signin", get search() { return search; }, hash: "", assign: (u: string) => void (assigned = u), replace() {}, reload() {} },
    history: { state: null, replaceState() {} },
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win());

  const issued = new Map<string, { challenge: string; user: string }>();
  const spent = new Set<string>();
  const tokenCalls: { code: string; verifierOk: boolean }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { auth_code?: string; code_verifier?: string };
      const rec = issued.get(body.auth_code ?? "");
      const ok = !!(rec && !spent.has(body.auth_code!) && body.code_verifier && s256(body.code_verifier) === rec.challenge);
      if (String(input).includes("grant_type=pkce")) tokenCalls.push({ code: body.auth_code ?? "", verifierOk: ok });
      if (body.auth_code) spent.add(body.auth_code);
      if (!String(input).includes("grant_type=pkce") || !rec || !ok) return new Response(JSON.stringify({ code: 400, error_code: "bad_code_verifier", msg: "code challenge does not match previously saved code verifier" }), { status: 400, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ access_token: jwt(rec.user), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "refresh-test", user: { id: rec.user, aud: "authenticated" } }), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  vi.doMock("next/headers", () => ({
    cookies: async () => ({
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      set: (name: string, value: string, o?: { maxAge?: number }) => write(name, value, o?.maxAge ?? null),
    }),
  }));

  let n = 0;
  /** A new tab: fresh modules, so a fresh browser client singleton over the same cookies. Returns its page-side pieces. */
  async function tab(atSearch = "") {
    vi.resetModules();
    vi.doMock("next/headers", () => ({
      cookies: async () => ({
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        set: (name: string, value: string, o?: { maxAge?: number }) => write(name, value, o?.maxAge ?? null),
      }),
    }));
    search = atSearch;
    vi.stubGlobal("window", win());
    const { supabaseBrowser } = await import("../src/lib/supabase/client");
    const { readSignInState } = await import("../src/lib/auth/account");
    return {
      auth: supabaseBrowser().auth,
      state: () => readSignInState(supabaseBrowser().auth),
      /** What the page's Continue with Google does; returns the challenge and flow id Supabase would receive. */
      async start() {
        assigned = null;
        const { error } = await supabaseBrowser().auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${ORIGIN}/auth/callback` } });
        expect(error).toBeNull();
        const u = new URL(assigned!);
        const back = new URL(u.searchParams.get("redirect_to")!);
        const challenge = u.searchParams.get("code_challenge")!;
        const flowId = back.searchParams.get("sb_flow_id")!;
        const code = `code-${++n}`;
        issued.set(code, { challenge, user: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` });
        return { code, flowId };
      },
    };
  }
  /** The real callback route, as Supabase's redirect would reach it. */
  async function callback(code: string, flowId: string | null) {
    vi.resetModules();
    vi.doMock("next/headers", () => ({
      cookies: async () => ({
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        set: (name: string, value: string, o?: { maxAge?: number }) => write(name, value, o?.maxAge ?? null),
      }),
    }));
    const { GET } = await import("../src/app/auth/callback/route");
    const q = new URLSearchParams({ code, ...(flowId ? { sb_flow_id: flowId } : {}) });
    const r = await GET(new Request(`${ORIGIN}/auth/callback?${q}`));
    const to = new URL(r.headers.get("location")!);
    return to.pathname + to.search;
  }
  return { jar, tab, callback, tokenCalls };
}

describe("s7: sign-ins started by the real browser client survive other tabs and crafted links", () => {
  it("control: two sign-ins started by the real browser client, no other tab: both finish in either order", async () => {
    const b = browser();
    const t1 = await b.tab();
    const a = await t1.start();
    const t2 = await b.tab();
    const c = await t2.start();
    expect(a.flowId).not.toBe(c.flowId);
    expect(await b.callback(c.code, c.flowId)).toBe("/wallet");
    expect(await b.callback(a.code, a.flowId)).toBe("/wallet");
  });

  it("a third tab opened at /signin (real readSignInState, no session) leaves both pending sign-ins finishable", async () => {
    const b = browser();
    const a = await (await b.tab()).start();
    const c = await (await b.tab()).start();
    const before = [...b.jar.keys()].sort();
    const third = await b.tab();
    expect((await third.state()).kind).toBe("signed-out");
    expect([...b.jar.keys()].sort()).toEqual(before);
    expect(await b.callback(a.code, a.flowId)).toBe("/wallet");
    expect(await b.callback(c.code, c.flowId)).toBe("/wallet");
  });

  it("a third tab at /signin?code=junk (no flow id): both flow slots survive and both sign-ins finish", async () => {
    const b = browser();
    const a = await (await b.tab()).start();
    const c = await (await b.tab()).start();
    const third = await b.tab("?code=junk");
    await third.state();
    expect(await b.callback(a.code, a.flowId)).toBe("/wallet");
    expect(await b.callback(c.code, c.flowId)).toBe("/wallet");
  });

  it("a third tab at /signin?code=junk&sb_flow_id=<well-formed, names no flow> spends nothing", async () => {
    const b = browser();
    const a = await (await b.tab()).start();
    const c = await (await b.tab()).start();
    const before = [...b.jar.keys()].sort();
    const third = await b.tab("?code=junk&sb_flow_id=0123456789abcdef");
    await third.state();
    expect([...b.jar.keys()].sort()).toEqual(before);
    expect(await b.callback(a.code, a.flowId)).toBe("/wallet");
    expect(await b.callback(c.code, c.flowId)).toBe("/wallet");
  });

  it("a crafted callback address (junk code, with no flow id or an unknown one) spends neither pending sign-in", async () => {
    const b = browser();
    const a = await (await b.tab()).start();
    const c = await (await b.tab()).start();
    const before = [...b.jar.keys()].sort();
    expect(await b.callback("junk", "0123456789abcdef")).toBe("/signin?error=expired");
    expect([...b.jar.keys()].sort()).toEqual(before);
    expect(await b.callback("junk", null)).toBe("/signin?error=expired");
    expect(await b.callback(a.code, a.flowId)).toBe("/wallet");
    expect(await b.callback(c.code, c.flowId)).toBe("/wallet");
  });

  it("seven sign-ins in one browser: the two oldest are expired, the five newest finish, and the cookies stay bounded", async () => {
    const b = browser();
    const flows = [];
    for (let i = 0; i < 7; i++) flows.push(await (await b.tab()).start());
    const verifierCookies = [...b.jar.keys()].filter((k) => k.endsWith("-code-verifier"));
    // five slots, the index and the legacy copy
    expect(verifierCookies.length).toBeLessThanOrEqual(7);
    const results: string[] = [];
    for (const f of flows) results.push(await b.callback(f.code, f.flowId));
    expect(results.slice(0, 2)).toEqual(["/signin?error=expired", "/signin?error=expired"]);
    expect(results.slice(2)).toEqual(["/wallet", "/wallet", "/wallet", "/wallet", "/wallet"]);
    expect([...b.jar.keys()].filter((k) => k.includes("-flow-"))).toEqual([]);
  });
});

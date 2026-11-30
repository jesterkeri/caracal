// Codex sign-in R2 (REVISE, two P2):
// 1. With history.replaceState refused, /signin loaded the page again only when the fragment held a field other than
//    error, error_code and error_description, so a token in one of those values (#error_description=<token>) stayed in
//    the address. Now any refused clear loads the page again without the fragment.
// 2. Two Google sign-ins started in two tabs share one browser: without a flow id, the callback exchanged the code with
//    the latest verifier, so finishing the first tab sent the second tab's verifier and failed (and spent it). The
//    browser client now puts each flow's id on its callback address (sb_flow_id), and the callback (and the site root,
//    which forwards a code) passes it to exchangeCodeForSession.
// Real: the /signin page, both routes, auth-js 2.119.2 through @supabase/ssr's server client (cookie storage), and a fake
// Supabase /token endpoint that checks PKCE as Supabase does (the verifier must hash to that code's challenge).
// Faked: React's hooks, next/headers' cookie store, the browser's location and history, and the network.
import { createHash } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@supabase/ssr");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.doUnmock("next/headers");
  vi.resetModules();
});

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.SENTINEL_PAYLOAD.SENTINEL_SIG";

describe("Codex sign-in R2 #1: a refused fragment clear never leaves a token in the address", () => {
  const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
  const signedOut = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };

  async function visit(search: string, hash: string, opts: { replaceAlsoRefuses?: boolean } = {}) {
    const effects: (() => unknown)[] = [];
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      return { ...actual, default: actual, useState: (init: unknown) => [init, () => {}], useEffect: (fn: () => unknown) => void effects.push(fn) };
    });
    vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: signedOut }) }));
    vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve({ disconnect: async () => {} }) }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.stubGlobal("history", {
      replaceState: () => {
        throw new DOMException("refused", "SecurityError");
      },
    });
    const replace = vi.fn(() => {
      if (opts.replaceAlsoRefuses) throw new DOMException("refused", "SecurityError");
    });
    vi.stubGlobal("window", { location: { replace, reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search, hash }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    const mod = await import("../src/app/signin/page");
    mod.default();
    effects.forEach((f) => f());
    await new Promise((r) => setTimeout(r, 20));
    return { replace, logged: logs.mock.calls.map((c) => c.join(" ")).join("\n") };
  }

  it.each(["error", "error_code", "error_description"])("a token in %s: the page loads again without the fragment, and the token is not logged", async (field) => {
    const r = await visit("?error=not_started", `#${field}=${TOKEN}`);
    expect(r.replace).toHaveBeenCalledWith("/signin?error=not_started");
    expect(r.logged).not.toContain("SENTINEL");
  });

  it("control: a known error code alone is also cleared by loading again, and still logged by name only", async () => {
    const r = await visit("?error=not_started", "#error=invalid_request&error_code=flow_state_already_used");
    expect(r.replace).toHaveBeenCalledWith("/signin?error=not_started");
    expect(r.logged).toContain("flow_state_already_used");
  });

  it("both refused: the page says in the log that the fragment may still be there, never what it held", async () => {
    const r = await visit("", `#error_description=${TOKEN}`, { replaceAlsoRefuses: true });
    expect(r.logged).toContain("may still hold it");
    expect(r.logged).not.toContain("SENTINEL");
  });
});

describe("Codex sign-in R2 #2: two sign-ins started in two tabs each finish with their own verifier", () => {
  it("the browser client asks auth-js to put each sign-in's flow id on its callback address", async () => {
    const seen: unknown[] = [];
    vi.doMock("@supabase/ssr", () => ({ createBrowserClient: (_u: string, _k: string, o: unknown) => (seen.push(o), {}) }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    const { supabaseBrowser } = await import("../src/lib/supabase/client");
    supabaseBrowser();
    expect(seen[0]).toMatchObject({ auth: { experimental: { appendPkceFlowIdToRedirects: true } } });
  });

  const URL_ = "https://abc.supabase.co";
  const s256 = (v: string) => createHash("sha256").update(v).digest("base64url");
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  // A structurally valid, unsigned test token for a made-up user. Never a real credential.
  const jwt = (sub: string) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600, aud: "authenticated", role: "authenticated" })}.sig`;

  /** One browser's cookie jar, two tabs each starting Google sign-in, and a Supabase that checks PKCE. */
  async function twoTabs() {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    const jar = new Map<string, string>();
    const all = () => [...jar].map(([name, value]) => ({ name, value }));
    const set = (n: string, v: string) => (v === "" ? jar.delete(n) : jar.set(n, v));
    // A tab's client as the real browser client builds it (same experimental option), over the shared cookies.
    const tab = () =>
      createServerClient(URL_, "anon-test-key", {
        cookies: { getAll: all, setAll: (cs) => cs.forEach((c) => set(c.name, c.value)) },
        auth: { experimental: { appendPkceFlowIdToRedirects: true } },
      });
    const start = async () => {
      const { data } = await tab().auth.signInWithOAuth({ provider: "google", options: { redirectTo: "https://caracal.test/auth/callback", skipBrowserRedirect: true } });
      const u = new URL(data.url!);
      const back = new URL(u.searchParams.get("redirect_to")!);
      return { challenge: u.searchParams.get("code_challenge")!, flowId: back.searchParams.get("sb_flow_id") };
    };
    const a = await start();
    const b = await start();
    // Supabase issues each flow a code bound to its challenge; /token accepts the code only with the matching verifier.
    const codes = new Map([
      ["code-a", { challenge: a.challenge, user: "11111111-1111-4111-8111-111111111111" }],
      ["code-b", { challenge: b.challenge, user: "22222222-2222-4222-8222-222222222222" }],
    ]);
    const spent = new Set<string>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { auth_code?: string; code_verifier?: string };
        const issued = codes.get(body.auth_code ?? "");
        const ok = issued && !spent.has(body.auth_code!) && body.code_verifier && s256(body.code_verifier) === issued.challenge;
        if (body.auth_code) spent.add(body.auth_code);
        if (!String(input).includes("grant_type=pkce") || !ok) return new Response(JSON.stringify({ code: 400, error_code: "bad_code_verifier", msg: "code challenge does not match previously saved code verifier" }), { status: 400, headers: { "content-type": "application/json" } });
        return new Response(JSON.stringify({ access_token: jwt(issued.user), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "refresh-test", user: { id: issued.user, aud: "authenticated" } }), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    vi.doMock("next/headers", () => ({ cookies: async () => ({ getAll: all, set }) }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("../src/app/auth/callback/route");
    const finish = async (code: string, flowId: string | null) => {
      const q = new URLSearchParams({ code, ...(flowId ? { sb_flow_id: flowId } : {}) });
      const r = await GET(new Request(`https://caracal.test/auth/callback?${q}`));
      return new URL(r.headers.get("location")!).pathname;
    };
    return { a, b, finish };
  }

  it("the redirect addresses carry each flow's own id", async () => {
    const { a, b } = await twoTabs();
    expect(a.flowId).toMatch(/^[a-zA-Z0-9_-]{8,64}$/);
    expect(b.flowId).toMatch(/^[a-zA-Z0-9_-]{8,64}$/);
    expect(a.flowId).not.toBe(b.flowId);
  });

  it("the first tab finishes first: both sign-ins finish", async () => {
    const { a, b, finish } = await twoTabs();
    expect(await finish("code-a", a.flowId)).toBe("/wallet");
    expect(await finish("code-b", b.flowId)).toBe("/wallet");
  });

  it("the second tab finishes first: both sign-ins finish", async () => {
    const { a, b, finish } = await twoTabs();
    expect(await finish("code-b", b.flowId)).toBe("/wallet");
    expect(await finish("code-a", a.flowId)).toBe("/wallet");
  });

  it("control: an address without a flow id still uses the latest verifier (the last tab started)", async () => {
    const { finish } = await twoTabs();
    expect(await finish("code-b", null)).toBe("/wallet");
  });

  it("a malformed flow id is refused as expired before anything is exchanged", async () => {
    const { finish } = await twoTabs();
    expect(await finish("code-a", "bad id!")).toBe("/signin");
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
});

describe("Codex sign-in R2 #2: the site root forwards the flow id with the code", () => {
  it.each([
    ["a flow id", "?code=ab12&sb_flow_id=0123456789abcdef", "https://caracal.test/auth/callback?code=ab12&sb_flow_id=0123456789abcdef"],
    ["none", "?code=ab12", "https://caracal.test/auth/callback?code=ab12"],
    ["a malformed one (still refused at the callback)", "?code=ab12&sb_flow_id=%3Cscript%3E", "https://caracal.test/auth/callback?code=ab12&sb_flow_id=x"],
  ])("%s", async (_n, q, to) => {
    const { GET } = await import("../src/app/route");
    const r = GET(new Request(`https://caracal.test/${q}`));
    expect(r.headers.get("location")).toBe(to);
  });
});

// Adversary s10 on Caracal's Google sign-in (936740a, over the whole component). These attacks all FAILED to find a
// defect; they are kept as regression checks. The real page, callback and root route code run; only React state and
// effects, the browser address, and the Supabase exchange are faked.
//  1. Crafted /signin addresses (query keys that name inherited object members, repeated and bracketed keys, a
//     100 KB value, token-shaped fragment fields): the only wording that can appear is one of SIGNIN_ERRORS, and no
//     token-shaped value reaches the console.
//  2. The callback and the site root answer a request whose address has repeated or array-like keys, a doubled slash
//     or look-alike redirect parameters, with a same-origin Location and no token in a log line.
//  3. A fragment clear that the browser refuses leaves nothing token-shaped in the log, and a signed-out page with an
//     error in both the query and the fragment shows the query's cause.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGNIN_ERRORS } from "../src/lib/auth/signin-errors";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/supabase/server");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.S10_SENTINEL_PAYLOAD.S10_SENTINEL_SIG";
const ORIGIN = "https://caracal.test";
const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
const signedOutAuth = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };

type El = { type?: unknown; props?: { children?: unknown; role?: string } };

function walk(node: unknown, texts: string[], els: El[]): void {
  if (Array.isArray(node)) return void node.forEach((n) => walk(n, texts, els));
  if (typeof node === "string") return void texts.push(node);
  if (typeof node !== "object" || node === null) return;
  els.push(node as El);
  walk((node as El).props?.children, texts, els);
}

function alertTexts(tree: unknown): string[] {
  const els: El[] = [];
  walk(tree, [], els);
  return els
    .filter((e) => e.props?.role === "alert")
    .map((e) => {
      const t: string[] = [];
      walk(e.props?.children, t, []);
      return t.join("");
    });
}

/** A mounted sign-in page, state kept in `values`, the address held in `loc`. `replaceState` may be made to throw. */
async function mount(search: string, hash: string, opts: { replaceThrows?: boolean } = {}) {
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
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: signedOutAuth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve({ disconnect: async () => {} }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const loc = { replace: vi.fn(), reload: vi.fn(), origin: ORIGIN, pathname: "/signin", search, hash };
  vi.stubGlobal("history", {
    replaceState: (_s: unknown, _t: string, url: string) => {
      if (opts.replaceThrows) throw new DOMException("refused", "SecurityError");
      loc.hash = new URL(url, ORIGIN).hash;
    },
  });
  vi.stubGlobal("window", { location: loc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const logs = vi.spyOn(console, "error").mockImplementation(() => {});
  const mod = await import("../src/app/signin/page");
  const render = () => {
    cursor = 0;
    return mod.default();
  };
  render();
  effects.splice(0).forEach((f) => f());
  await new Promise((r) => setTimeout(r, 20));
  return { tree: render(), loc, logged: () => logs.mock.calls.map((c) => c.join(" ")).join("\n") };
}

const FIXED = new Set<string>(Object.values(SIGNIN_ERRORS));

describe("s10 1: crafted /signin addresses show only fixed wording", () => {
  it("control: a known code shows its fixed message", async () => {
    const p = await mount("?error=cancelled", "");
    expect(alertTexts(p.tree)).toEqual([SIGNIN_ERRORS.cancelled]);
  });

  it("inherited member names, repeated and bracketed keys and a 100 KB value show a fixed message or none, and log nothing token-shaped", async () => {
    const queries = [
      "?error=__proto__",
      "?error=constructor",
      "?error=toString",
      "?error=hasOwnProperty",
      "?error[]=expired",
      "?error=%00",
      "?error=expired&error=config",
      `?error=${"a".repeat(100_000)}`,
      `?error=${TOKEN}`,
    ];
    for (const q of queries) {
      const p = await mount(q, `#error=${TOKEN}&error_code=${TOKEN}&error_description=${TOKEN}&access_token=${TOKEN}`);
      const shown = alertTexts(p.tree);
      for (const s of shown) expect(FIXED.has(s), `${q.slice(0, 40)} showed ${s}`).toBe(true);
      expect(p.logged()).not.toContain("S10_SENTINEL");
      expect(p.loc.hash).toBe("");
      vi.resetModules();
    }
  });

  it("a recognised query cause wins over the fragment's", async () => {
    const p = await mount("?error=cancelled", "#error=invalid_request&error_code=flow_state_already_used");
    expect(alertTexts(p.tree)).toEqual([SIGNIN_ERRORS.cancelled]);
  });

  it("a refused fragment clear loads the page again without the fragment and logs no token", async () => {
    const p = await mount("?error=not_started", `#error_description=${TOKEN}`, { replaceThrows: true });
    expect(p.loc.replace).toHaveBeenCalledWith("/signin?error=not_started");
    expect(p.logged()).not.toContain("S10_SENTINEL");
  });
});

async function callbackRoute(url: string, exchange: (code: string, o?: { flowId?: string }) => unknown) {
  vi.doMock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { exchangeCodeForSession: exchange } }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const logs = vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/auth/callback/route");
  const res = await GET(new Request(url));
  return { res, to: new URL(res.headers.get("location") ?? "", ORIGIN), logged: logs.mock.calls.map((c) => c.join(" ")).join("\n") };
}

describe("s10 2: the callback and the site root stay on this origin", () => {
  it("control: a plain code exchanges and goes to /wallet", async () => {
    const exchange = vi.fn(async () => ({ error: null }));
    const r = await callbackRoute(`${ORIGIN}/auth/callback?code=good`, exchange);
    expect(exchange).toHaveBeenCalledWith("good", undefined);
    expect(r.to.href).toBe(`${ORIGIN}/wallet`);
  });

  it("a doubled slash, repeated and bracketed keys never leave the origin or reach a log", async () => {
    const urls = [
      `${ORIGIN}//auth/callback?code=x`,
      `${ORIGIN}/auth/callback?code=x&code=y&sb_flow_id=abcdefgh&sb_flow_id=bad`,
      `${ORIGIN}/auth/callback?code[]=x`,
      `${ORIGIN}/auth/callback?error=${TOKEN}&error_code=${TOKEN}&error_description=${TOKEN}`,
      `${ORIGIN}/auth/callback?error=//evil.example`,
    ];
    for (const u of urls) {
      const r = await callbackRoute(u, async () => ({ error: { name: "AuthApiError", code: TOKEN, status: 400, message: TOKEN } }));
      expect(r.to.origin, u).toBe(ORIGIN);
      expect(r.logged).not.toContain("S10_SENTINEL");
      vi.resetModules();
    }
  });

  it("the site root forwards only a code and a well-formed flow id, or goes to /signin, on this origin", async () => {
    const { GET } = await import("../src/app/route");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const urls = [
      `${ORIGIN}/?code=x&sb_flow_id=abcdefgh&next=//evil.example&redirect_to=//evil.example`,
      `${ORIGIN}/?code=x&sb_flow_id=${TOKEN}`,
      `${ORIGIN}/?error=${TOKEN}&error_code=${TOKEN}`,
      `${ORIGIN}/?code[]=x`,
    ];
    for (const u of urls) {
      const res = GET(new Request(u));
      const to = new URL(res.headers.get("location") ?? "", ORIGIN);
      expect(to.origin, u).toBe(ORIGIN);
      expect(to.href).not.toContain("evil");
      expect(to.href).not.toContain("S10_SENTINEL");
    }
  });
});

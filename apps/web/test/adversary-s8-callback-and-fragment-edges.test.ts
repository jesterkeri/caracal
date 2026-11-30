// Adversary s8 on Caracal's Google sign-in (e2c2565, over the whole component). These attacks all FAILED to find a
// defect; they are kept as regression checks. The real routes and page code run; only React state and effects, the
// browser address and the Supabase exchange are faked.
//  1. The callback's flow id boundary: 8 and 64 characters of [A-Za-z0-9_-] are passed to the exchange, and every
//     near miss (7, 65, a trailing newline or space, a non-ASCII digit, an encoded NUL) is refused as expired before
//     anything is exchanged or spent.
//  2. The callback never leaks what a hostile exchange answer or thrown value carried (a thrown null, string, number or
//     plain object, a returned error with token-shaped name, code and message), and still answers with a fixed code.
//  3. The site root forwards only the code and a well-formed flow id to the callback, whatever else the link carries.
//  4. The sign-in page's remembered fragment cause (5 s, module level) is never shown for a different address.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGNIN_ERRORS } from "../src/lib/auth/signin-errors";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/server");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.S8_SENTINEL_PAYLOAD.S8_SENTINEL_SIG";
const ORIGIN = "https://caracal.test";

async function callback(search: string, exchange: (code: string, opts?: { flowId?: string }) => unknown) {
  vi.doMock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { exchangeCodeForSession: exchange } }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const logs = vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/auth/callback/route");
  const res = await GET(new Request(`${ORIGIN}/auth/callback${search}`));
  return { to: new URL(res.headers.get("location") ?? "", ORIGIN), status: res.status, logged: logs.mock.calls.map((c) => c.join(" ")).join("\n") };
}

describe("s8 1: the callback's flow id boundary", () => {
  it("control: an 8 and a 64 character id (with - and _) reach the exchange and go to /wallet", async () => {
    for (const id of ["abcdefgh", "A-b_C-d_" + "x".repeat(56)]) {
      const exchange = vi.fn(async () => ({ error: null }));
      const r = await callback(`?code=good&sb_flow_id=${id}`, exchange);
      expect(exchange).toHaveBeenCalledWith("good", { flowId: id });
      expect(r.to.pathname).toBe("/wallet");
      vi.resetModules();
    }
  });

  it("near misses are expired and nothing is exchanged", async () => {
    const bad = ["a".repeat(7), "a".repeat(65), "abcdefgh%0A", "abcdefgh%20", "abcd%20efgh", "abcdefg%C3%A9", "abcdefg%D9%A3", "abcdefgh%00", "", "abcdefgh%2F..%2Fx"];
    for (const id of bad) {
      const exchange = vi.fn(async () => ({ error: null }));
      const r = await callback(`?code=good&sb_flow_id=${id}`, exchange);
      expect(exchange, `flow id ${JSON.stringify(id)}`).not.toHaveBeenCalled();
      expect(r.to.pathname + r.to.search).toBe("/signin?error=expired");
      vi.resetModules();
    }
  });
});

describe("s8 2: hostile exchange answers never reach a log", () => {
  it("control: a returned expired-attempt error is expired and logs its known code", async () => {
    const r = await callback("?code=x", async () => ({ error: { name: "AuthApiError", code: "flow_state_expired", status: 400, message: "invalid flow state, flow state has expired" } }));
    expect(r.to.search).toBe("?error=expired");
    expect(r.logged).toContain("flow_state_expired");
  });

  it("thrown and returned values of every shape give a fixed code and log no token", async () => {
    const cases: unknown[] = [
      null,
      undefined,
      TOKEN,
      42,
      { message: TOKEN },
      new Error(TOKEN),
      new TypeError(TOKEN),
      Object.assign(new Error(TOKEN), { name: TOKEN, code: TOKEN, status: 400 }),
    ];
    for (const thrown of cases) {
      const r = await callback("?code=x", async () => {
        throw thrown;
      });
      expect(Object.keys(SIGNIN_ERRORS), String(thrown)).toContain(r.to.searchParams.get("error"));
      expect(r.to.origin).toBe(ORIGIN);
      expect(r.logged).not.toContain("S8_SENTINEL");
      vi.resetModules();
    }
    for (const error of [{ name: TOKEN, code: TOKEN, status: 400, message: TOKEN }, { code: TOKEN, message: TOKEN }, { message: TOKEN, status: TOKEN }]) {
      const r = await callback("?code=x", async () => ({ error }));
      expect(r.to.search).toBe("?error=failed");
      expect(r.logged).not.toContain("S8_SENTINEL");
      vi.resetModules();
    }
  });
});

describe("s8 3: the site root forwards only the code and a well-formed flow id", () => {
  async function root(search: string) {
    const { GET } = await import("../src/app/route");
    const res = GET(new Request(`${ORIGIN}/${search}`));
    return new URL(res.headers.get("location") ?? "");
  }

  it("control: a code and a good flow id are forwarded, nothing else", async () => {
    const to = await root("?code=c1&sb_flow_id=abcdefgh&state=evil&next=//evil.example&redirect_to=https://evil.example");
    expect(to.origin).toBe(ORIGIN);
    expect(to.pathname).toBe("/auth/callback");
    expect([...to.searchParams.keys()].sort()).toEqual(["code", "sb_flow_id"]);
  });

  it("a malformed flow id is forwarded as one the callback refuses", async () => {
    const to = await root("?code=c1&sb_flow_id=" + encodeURIComponent("abcdefgh\n"));
    expect(to.searchParams.get("sb_flow_id")).toBe("x");
  });
});

describe("s8 4: a remembered fragment cause is shown only for the address it came from", () => {
  const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
  const signedOut = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };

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

  it("the same module visited at another address within 5 s shows nothing from the earlier fragment", async () => {
    const effects: (() => unknown)[] = [];
    let values: unknown[] = [];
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
    vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: signedOut }) }));
    vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve({ disconnect: async () => {} }) }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mod = await import("../src/app/signin/page");

    async function visit(search: string, hash: string) {
      values = [];
      cursor = 0;
      const loc = { reload: vi.fn(), origin: ORIGIN, pathname: "/signin", search, hash };
      vi.stubGlobal("history", { replaceState: (_s: unknown, _t: string, url: string) => void (loc.hash = new URL(url, ORIGIN).hash) });
      vi.stubGlobal("window", { location: loc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
      mod.default();
      effects.splice(0).forEach((f) => f());
      await new Promise((r) => setTimeout(r, 20));
      cursor = 0;
      return alerts(mod.default());
    }

    expect(await visit("?error=not_started", "#error=invalid_request&error_code=flow_state_already_used")).toEqual([SIGNIN_ERRORS.expired]);
    expect(await visit("", "")).toEqual([]);
    expect(await visit("?error=cancelled", "")).toEqual([SIGNIN_ERRORS.cancelled]);
  });
});

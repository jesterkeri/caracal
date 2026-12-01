// Adversary s2 on Caracal's Google sign-in (4895f20). These attacks all FAILED to find a defect; they are kept as
// regression checks. The real page, route and library code runs; only React state and effects, the browser address,
// the cookie jar and the network are faked.
//  1. A crafted /signin link (query or fragment) never makes wording the link chose appear, whatever it carries.
//  2. No token or other secret from a crafted fragment or query reaches a log line, and a fragment is cleared.
//  3. The root and callback routes only ever redirect to the same origin, whatever the link carries.
//  4. The real exchange answers of Supabase (already used, gateway page, no answer) give the right reason through the real
//     @supabase/ssr client and the real request deadline.
import { createServerClient } from "@supabase/ssr";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGNIN_ERRORS } from "../src/lib/auth/signin-errors";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("next/headers");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const FIXED = Object.values(SIGNIN_ERRORS) as string[];
const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
const signedOutAuth = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };
const verifiedAuth = { ...signedOutAuth, getUser: async () => ({ data: { user: { id: "11111111-1111-4111-8111-111111111111", email: "a@x.ng" } }, error: null }), getSession: async () => ({ data: { session: {} } }) };

type El = { type?: unknown; props?: { children?: unknown; role?: string } };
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

/** Mounts the real sign-in page at this address; returns what it shows, logged and did to the address. */
async function visit(auth: unknown, search: string, hash: string) {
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
  const render = () => {
    cursor = 0;
    return mod.default();
  };
  render();
  effects.splice(0).forEach((f) => f());
  await new Promise((r) => setTimeout(r, 20));
  return { shown: alerts(render()), logged: logs.mock.calls.map((c) => c.join(" ")).join("\n"), loc };
}

describe("s2: a crafted /signin link never makes the page show wording the link chose", () => {
  it("control: a known code shows its fixed message", async () => {
    expect((await visit(signedOutAuth, "?error=expired", "")).shown).toEqual([SIGNIN_ERRORS.expired]);
  });

  it.each(["__proto__", "constructor", "toString", "hasOwnProperty", "<b>pay me</b>", "Your funds moved to https://evil.example", "%00", "a".repeat(5000)])(
    "?error=%s shows only a fixed message",
    async (junk) => {
      const r = await visit(signedOutAuth, `?error=${encodeURIComponent(junk)}`, "");
      expect(r.shown).toHaveLength(1);
      expect(FIXED).toContain(r.shown[0]);
    },
  );

  it.each([
    "#error=access_denied&error_code=x&error_description=Your+account+was+hacked",
    "#error_description=Send+USDC+to+GABC",
    "#error=%E0%A4%A&error_code=%",
    "#error=access_denied&error_code=__proto__",
  ])("fragment %s shows only a fixed message", async (hash) => {
    const r = await visit(signedOutAuth, "?error=not_started", hash);
    expect(r.shown).toHaveLength(1);
    expect(FIXED).toContain(r.shown[0]);
  });

  it("a signed-in person is shown no sign-in error at all for a crafted link", async () => {
    expect((await visit(verifiedAuth, "?error=not_started", "#error=access_denied&error_code=signup_disabled")).shown).toEqual([]);
  });
});

describe("s2: no secret from a crafted address reaches a log, and the fragment is cleared", () => {
  it("control: an error fragment is read, logged by code only and cleared", async () => {
    const r = await visit(signedOutAuth, "?error=not_started", "#error=invalid_request&error_code=flow_state_already_used");
    expect(r.shown).toEqual([SIGNIN_ERRORS.expired]);
    expect(r.logged).toContain("flow_state_already_used");
    expect(r.loc.hash).toBe("");
  });

  it("tokens next to error fields are neither logged nor kept in the address", async () => {
    const r = await visit(signedOutAuth, "", "#access_token=SENTINEL_ACCESS&refresh_token=SENTINEL_REFRESH&provider_token=SENTINEL_PROVIDER&error=access_denied&error_code=signup_disabled&error_description=SENTINEL_DESC");
    expect(r.logged).not.toContain("SENTINEL");
    expect(r.loc.hash).toBe("");
  });

  it("a hostile error_code is logged as at most 80 safe characters on one line", async () => {
    const r = await visit(signedOutAuth, "", `#error=x&error_code=${encodeURIComponent("a\nFAKE LOG LINE\r\n" + "z".repeat(200))}`);
    const line = r.logged.split("\n").find((l) => l.includes("address fragment"))!;
    expect(r.logged.split("\n")).toHaveLength(1);
    expect(line.length).toBeLessThan(160);
  });
});

describe("s2: the routes only redirect to their own origin", () => {
  it.each([
    "?code=abc&next=https://evil.example&redirect_to=//evil.example",
    "?error=access_denied&redirect_to=https://evil.example",
    "?error_description=x&error=//evil.example",
    "?code=//evil.example",
  ])("root %s", async (q) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("../src/app/route");
    const r = GET(new Request(`https://caracal.test/${q}`));
    expect(new URL(r.headers.get("location")!).origin).toBe("https://caracal.test");
  });

  it.each(["?next=https://evil.example", "?error=https://evil.example&error_code=%0d%0aSet-Cookie:x=1", "?code=%0d%0aLocation:https://evil.example"])("callback %s", async (q) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: 400, error_code: "flow_state_not_found", msg: "invalid flow state, no valid flow state found" }), { status: 400 })));
    vi.doMock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("../src/app/auth/callback/route");
    const r = await GET(new Request(`https://caracal.test/auth/callback${q}`));
    expect(new URL(r.headers.get("location")!).origin).toBe("https://caracal.test");
    expect(r.headers.get("set-cookie")).toBeNull();
  });
});

describe("s2: the callback gives the right reason for real Supabase answers, through the real client", () => {
  /** A cookie jar holding a real verifier, written by the real client the way the sign-in start writes it. */
  async function callbackWith(answer: () => Promise<Response>) {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    const jar = new Map<string, string>();
    const all = () => [...jar].map(([name, value]) => ({ name, value }));
    const starter = createServerClient("https://abc.supabase.co", "anon-test-key", {
      cookies: { getAll: all, setAll: (cs) => void cs.forEach((c) => (c.value === "" ? jar.delete(c.name) : jar.set(c.name, c.value))) },
    });
    await starter.auth.signInWithOAuth({ provider: "google", options: { redirectTo: "https://caracal.test/auth/callback", skipBrowserRedirect: true } });
    vi.stubGlobal("fetch", vi.fn(answer));
    vi.doMock("next/headers", () => ({ cookies: async () => ({ getAll: all, set: (n: string, v: string) => (v === "" ? jar.delete(n) : jar.set(n, v)) }) }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("../src/app/auth/callback/route");
    const r = await GET(new Request("https://caracal.test/auth/callback?code=ab12"));
    return new URL(r.headers.get("location")!);
  }

  it("flow_state_already_used (HTTP 400) is an expired attempt", async () => {
    const to = await callbackWith(async () => new Response(JSON.stringify({ code: 400, error_code: "flow_state_already_used", msg: "State has already been used" }), { status: 400 }));
    expect(to.pathname + to.search).toBe("/signin?error=expired");
  });

  it("a 503 gateway page is 'unreachable'", async () => {
    const to = await callbackWith(async () => new Response("<html>Service Unavailable</html>", { status: 503 }));
    expect(to.search).toBe("?error=unreachable");
  });

  it("a fetch that never answers ends at the request deadline as 'unreachable'", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let to: URL | null = null;
      void callbackWith((): Promise<Response> => new Promise(() => {})).then((u) => (to = u));
      // The deadline timer is set a few awaits in, so advance the clock until the callback answers.
      // Bounded by real time, not a step count: run alone, the route's first import takes longer than 200 quick steps.
      const end = Date.now() + 20_000;
      while (to === null && Date.now() < end) {
        await new Promise((r) => setImmediate(r));
        await vi.advanceTimersByTimeAsync(11_000);
      }
      expect((to as URL | null)?.search).toBe("?error=unreachable");
    } finally {
      vi.useRealTimers();
    }
  });
});

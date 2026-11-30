// Codex sign-in R1 (REVISE, two P2):
// 1. A fragment holding tokens stayed in the address when the query carried a recognised error (only none or
//    not_started read the fragment), when sign-in was not set up here (the effect returned first), and when the browser
//    refused history.replaceState. Now the fragment is cleared first, whatever the query says and whether or not sign-in
//    is set up, and a refused replaceState loads the page again without a fragment that holds anything but error fields.
// 2. error_code went to the log through logSafe, which keeps letters, digits, "_", "-" and "." (a JWT's alphabet), so a
//    link could put a token in a log line. The page, the callback and the site root now log only known error names, or
//    "unrecognized".
// Real: the /signin page, both routes, lib/auth/signin-errors. Faked: React's hooks, the Supabase clients, the kit, the
// browser's location and history.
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

const TOKENS = "#access_token=SENTINEL_ACCESS&refresh_token=SENTINEL_REFRESH&provider_token=SENTINEL_PROVIDER&token_type=bearer";
const JWT_SHAPED = "eyJhbGciOiJIUzI1NiJ9.SENTINEL_PAYLOAD.SENTINEL_SIG";

const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
const signedOut = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };

/** Mounts the real /signin page at this address; returns the message it settles on, what it did to the address, and its logs. */
async function visit(search: string, hash: string, opts: { configured?: boolean; historyRefuses?: boolean } = {}) {
  const { configured = true, historyRefuses = false } = opts;
  const effects: (() => unknown)[] = [];
  const setters: { i: number; v: unknown }[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = i++;
        return [init, (v: unknown) => setters.push({ i: at, v })];
      },
      useEffect: (fn: () => unknown) => void effects.push(fn),
    };
  });
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: signedOut }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve({ disconnect: async () => {} }) }));
  if (configured) {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  } else {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  }
  const replaceState = vi.fn(() => {
    if (historyRefuses) throw new DOMException("refused", "SecurityError");
  });
  const replace = vi.fn();
  vi.stubGlobal("history", { replaceState });
  vi.stubGlobal("window", { location: { replace, reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search, hash }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const logs = vi.spyOn(console, "error").mockImplementation(() => {});
  const mod = await import("../src/app/signin/page");
  mod.default();
  effects.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 20));
  const set = setters.filter((s) => s.i === 0).map((s) => (typeof s.v === "function" ? (s.v as (p: null) => unknown)(null) : s.v));
  return { message: set.at(-1), replaceState, replace, logged: logs.mock.calls.map((c) => c.join(" ")).join("\n") };
}

/** The address left behind: cleared by replaceState, or by loading the page again without the fragment. */
const cleared = (r: { replaceState: { mock: { calls: unknown[][] } }; replace: { mock: { calls: unknown[][] } } }, to: string) =>
  r.replaceState.mock.calls.some((c) => c[2] === to) || r.replace.mock.calls.some((c) => c[0] === to);

describe("Codex sign-in R1 #1: a fragment holding tokens is always cleared", () => {
  it("control: with ?error=not_started the token fragment is cleared, and no token is logged", async () => {
    const r = await visit("?error=not_started", TOKENS);
    expect(r.replaceState).toHaveBeenCalledWith(null, "", "/signin?error=not_started");
    expect(r.logged).not.toContain("SENTINEL");
  });

  it.each(["expired", "cancelled", "failed", "unreachable", "config"] as const)("with a recognised query error (?error=%s) the token fragment is cleared too", async (q) => {
    const r = await visit(`?error=${q}`, TOKENS);
    expect(cleared(r, `/signin?error=${q}`)).toBe(true);
    expect(r.message).toBe(SIGNIN_ERRORS[q]);
    expect(r.logged).not.toContain("SENTINEL");
  });

  it("a recognised query error is still the message shown, not the fragment's", async () => {
    const r = await visit("?error=cancelled", "#error=invalid_request&error_code=flow_state_already_used");
    expect(r.message).toBe(SIGNIN_ERRORS.cancelled);
    expect(cleared(r, "/signin?error=cancelled")).toBe(true);
  });

  it("with sign-in not set up on this site, the token fragment is cleared", async () => {
    const r = await visit("", TOKENS, { configured: false });
    expect(cleared(r, "/signin")).toBe(true);
    expect(r.logged).not.toContain("SENTINEL");
  });

  it("a browser refusing history.replaceState: the page loads again without the token fragment", async () => {
    const r = await visit("?error=not_started", TOKENS, { historyRefuses: true });
    expect(r.replace).toHaveBeenCalledWith("/signin?error=not_started");
    expect(r.logged).not.toContain("SENTINEL");
  });

  // Changed by Codex sign-in R2 (disclosed): any field's value may carry a token, so a refused replaceState now loads
  // the page again without the fragment whatever its fields are. This was a control here that expected no reload.
  it("a refused replaceState with only error fields also loads the page again without the fragment", async () => {
    const r = await visit("?error=not_started", "#error=invalid_request&error_code=flow_state_already_used", { historyRefuses: true });
    expect(r.replace).toHaveBeenCalledWith("/signin?error=not_started");
  });
});

describe("Codex sign-in R1 #2: a token in error_code or error is never logged", () => {
  it("control: a known error code is still logged by name on the page", async () => {
    const r = await visit("?error=not_started", "#error=invalid_request&error_code=flow_state_already_used");
    expect(r.logged).toContain("flow_state_already_used");
  });

  it("the page: a JWT-shaped error_code in the fragment is logged as unrecognized", async () => {
    const r = await visit("?error=not_started", `#error=server_error&error_code=${JWT_SHAPED}`);
    expect(r.message).toBe(SIGNIN_ERRORS.failed);
    expect(r.logged).not.toContain("SENTINEL");
    expect(r.logged).toContain("unrecognized");
  });

  it("the page: a JWT-shaped error with no error_code is not logged either", async () => {
    const r = await visit("", `#error=${JWT_SHAPED}`);
    expect(r.logged).not.toContain("SENTINEL");
  });

  async function route(path: "/auth/callback" | "/", q: string) {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.doMock("@/lib/supabase/server", () => ({
      supabaseServer: async () => ({
        auth: {
          exchangeCodeForSession: async () => {
            throw new Error("not called in these tests");
          },
        },
      }),
    }));
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = path === "/" ? await import("../src/app/route") : await import("../src/app/auth/callback/route");
    const r = await GET(new Request(`https://caracal.test${path}${q}`));
    return { to: new URL(r.headers.get("location")!), logged: logs.mock.calls.map((c) => c.join(" ")).join("\n") };
  }

  it.each(["/auth/callback", "/"] as const)("%s: a JWT-shaped error_code in the query is logged as unrecognized", async (path) => {
    const r = await route(path, `?error=server_error&error_code=${JWT_SHAPED}`);
    expect(r.to.href).toBe("https://caracal.test/signin?error=failed");
    expect(r.logged).not.toContain("SENTINEL");
    expect(r.logged).toContain("unrecognized");
  });

  it.each(["/auth/callback", "/"] as const)("%s: a JWT-shaped error with no error_code is not logged", async (path) => {
    const r = await route(path, `?error=${JWT_SHAPED}`);
    expect(r.logged).not.toContain("SENTINEL");
  });

  it.each(["/auth/callback", "/"] as const)("control: %s still logs a known error code by name", async (path) => {
    const r = await route(path, "?error=invalid_request&error_code=flow_state_expired");
    expect(r.to.href).toBe("https://caracal.test/signin?error=expired");
    expect(r.logged).toContain("flow_state_expired");
  });
});

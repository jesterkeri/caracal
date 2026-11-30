// Codex sign-in R6 (REVISE, one P2, outside the diff): /signin cleared only the address fragment, keeping the whole query,
// so /signin?error=<token> (or any other query key or value carrying one) stayed in the address and history, and the
// fragment's clean-up or reload kept it too. The page now keeps only its path and a fixed error code: any other value of
// `error` becomes "failed" (the message it already showed), and every other query key and value, and the fragment, go.
// Real: the /signin page, lib/auth/signin-errors. Faked: React's hooks, the Supabase client, the kit, location and history.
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

const JWT = "eyJhbGciOiJIUzI1NiJ9.SENTINEL_PAYLOAD.SENTINEL_SIG";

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

/** The address the page leaves: the last one it moved to with replaceState or by loading again, else the one it was opened at. */
const left = (r: { replaceState: { mock: { calls: unknown[][] } }; replace: { mock: { calls: unknown[][] } } }, opened: string) =>
  String(r.replace.mock.calls.at(-1)?.[0] ?? r.replaceState.mock.calls.at(-1)?.[2] ?? opened);

const FRAGMENT = "#error=server_error&error_code=SENTINEL_CODE&error_description=SENTINEL_TEXT";

describe("Codex sign-in R6: no query value but a fixed error code is left in the sign-in address", () => {
  it.each([
    ["a token as the error", `?error=${JWT}`, "/signin?error=failed", SIGNIN_ERRORS.failed],
    ["a token beside a known error", `?error=expired&state=${JWT}`, "/signin?error=expired", SIGNIN_ERRORS.expired],
    ["a token as a query key", `?${JWT}=1`, "/signin", undefined],
    ["a code /signin never exchanges", `?code=SENTINEL_AUTH_CODE`, "/signin", undefined],
    ["a token in error_description", `?error=access_denied&error_description=${JWT}`, "/signin?error=failed", SIGNIN_ERRORS.failed],
  ])("%s, no fragment: the address keeps no token", async (_n, search, to, message) => {
    const r = await visit(search, "");
    expect(left(r, `/signin${search}`)).toBe(to);
    if (message) expect(r.message).toBe(message);
    expect(r.logged).not.toContain("SENTINEL");
  });

  it("a token in the query and an error fragment: both are gone", async () => {
    const r = await visit(`?error=${JWT}`, FRAGMENT);
    expect(left(r, `/signin?error=${JWT}${FRAGMENT}`)).toBe("/signin?error=failed");
  });

  it("history refuses: the page is loaded again at the kept address, not the old query", async () => {
    const r = await visit(`?error=expired&state=${JWT}`, "", { historyRefuses: true });
    expect(r.replace).toHaveBeenCalledWith("/signin?error=expired");
  });

  it("sign-in not set up here: a token in the query is cleared too", async () => {
    const r = await visit(`?state=${JWT}`, "", { configured: false });
    expect(left(r, `/signin?state=${JWT}`)).toBe("/signin");
  });

  it("control: /signin with no query or fragment is left as it is", async () => {
    const r = await visit("", "");
    expect(r.replaceState).not.toHaveBeenCalled();
    expect(r.replace).not.toHaveBeenCalled();
  });

  it("control: /signin?error=expired is left as it is and says why", async () => {
    const r = await visit("?error=expired", "");
    expect(r.replaceState).not.toHaveBeenCalled();
    expect(r.message).toBe(SIGNIN_ERRORS.expired);
  });
});

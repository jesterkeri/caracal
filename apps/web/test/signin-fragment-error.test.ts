// The sign-in page names Supabase's real error when it came after "#" (2026-11-30, the first live sign-in: Supabase
// could not match a retried sign-in to this browser, sent its error in the address fragment, the server saw no code
// and no error, and the page said "not started"). Only the fragment's error fields are read, never a token, and the
// fragment is cleared from the address. Also: flow_state_already_used is an expired attempt, not a generic failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGNIN_ERRORS, upstreamErrorCode } from "../src/lib/auth/signin-errors";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
const signedOut = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };

/** The message the page settles on for this address, and what it did to the address. */
async function shownFor(search: string, hash: string) {
  const effects: (() => unknown)[] = [];
  const setters: { i: number; v: unknown }[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return { ...actual, default: actual, useState: (init: unknown) => { const at = i++; return [at === 0 ? null : init, (v: unknown) => setters.push({ i: at, v })]; }, useEffect: (fn: () => unknown) => void effects.push(fn) };
  });
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: signedOut }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve({ disconnect: async () => {} }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const replaceState = vi.fn();
  vi.stubGlobal("history", { replaceState });
  vi.stubGlobal("window", { location: { replace: vi.fn(), reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search, hash }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const mod = await import("../src/app/signin/page");
  mod.default();
  effects.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 20));
  const set = setters.filter((s) => s.i === 0).map((s) => (typeof s.v === "function" ? (s.v as (p: null) => unknown)(null) : s.v));
  return { message: set.at(-1), replaceState, logged: (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c.join(" ")) };
}

describe("sign-in: Supabase's error after '#'", () => {
  it("control: no fragment, the page says the sign-in did not go through", async () => {
    const r = await shownFor("?error=not_started", "");
    expect(r.message).toBe(SIGNIN_ERRORS.not_started);
    expect(r.replaceState).not.toHaveBeenCalled();
  });

  it("an already-used sign-in reported after '#' is shown as expired, and the fragment is cleared", async () => {
    const r = await shownFor("?error=not_started", "#error=invalid_request&error_code=flow_state_already_used&error_description=State+has+already+been+used");
    expect(r.message).toBe(SIGNIN_ERRORS.expired);
    expect(r.replaceState).toHaveBeenCalledWith(null, "", "/signin?error=not_started");
  });

  it("a fragment holding tokens and no error changes nothing but is cleared, and no token is logged", async () => {
    const r = await shownFor("?error=not_started", "#access_token=SECRETTOKEN&refresh_token=SECRETREFRESH&token_type=bearer");
    expect(r.message).toBe(SIGNIN_ERRORS.not_started);
    expect(r.replaceState).toHaveBeenCalled();
    expect(r.logged.join(" ")).not.toContain("SECRET");
  });

  it("flow_state_already_used from Supabase is an expired attempt", () => {
    expect(upstreamErrorCode(new URLSearchParams("error=invalid_request&error_code=flow_state_already_used"))).toBe("expired");
  });
});

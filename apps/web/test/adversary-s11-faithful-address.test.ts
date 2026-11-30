// Adversary s11 on Caracal's Google sign-in (45c4448, over the whole component). These attacks all FAILED to find a
// defect; they are kept as regression checks. Earlier page tests fake history.replaceState so that it moves only the
// fragment (s8, s10) or nothing at all (codex-signin-r6). After Codex sign-in R6 the page also drops query keys, so
// here location behaves as a browser's does: replaceState moves the path, the query and the fragment together, and
// React StrictMode runs the effect, cleans it up and runs it again. Real: the /signin page and lib/auth. Faked:
// React's hooks, the browser address, history, and the Supabase auth object.
//  1. A failed sign-in address with extra query keys and a fragment error shows the fragment's real cause in both
//     effect runs, and leaves only a fixed error code in the address.
//  2. A token-shaped query or fragment never survives in the address, a log line or the message.
//  3. A person signed in already is not shown the failed-sign-in message from the address.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGNIN_ERRORS } from "../src/lib/auth/signin-errors";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const ORIGIN = "https://caracal.test";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.S11_SENTINEL_PAYLOAD.S11_SENTINEL_SIG";
const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
const signedOutAuth = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };
const signedInAuth = { ...signedOutAuth, getUser: async () => ({ data: { user: { id: "u1", email: "a@x.ng" } }, error: null }) };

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

/** Opens /signin at this address with a browser-faithful location, runs the effect twice (StrictMode), reads the result. */
async function open(search: string, hash: string, auth: typeof signedOutAuth | typeof signedInAuth) {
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
  const loc = { replace: vi.fn(), reload: vi.fn(), origin: ORIGIN, pathname: "/signin", search, hash };
  const moved: string[] = [];
  vi.stubGlobal("history", {
    replaceState: (_s: unknown, _t: string, url: string) => {
      const u = new URL(url, ORIGIN);
      moved.push(url);
      loc.pathname = u.pathname;
      loc.search = u.search;
      loc.hash = u.hash;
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
  const run = effects.splice(0);
  const cleanups = run.map((f) => f());
  await new Promise((r) => setTimeout(r, 20));
  const first = alerts(render());
  // StrictMode: clean up and run the same effect again, with the address as the first run left it.
  cleanups.forEach((c) => typeof c === "function" && c());
  run.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 20));
  return { first, second: alerts(render()), address: loc.pathname + loc.search + loc.hash, moved, replace: loc.replace, logged: logs.mock.calls.map((c) => c.join(" ")).join("\n") };
}

const FRAGMENT = "#error=access_denied&error_code=flow_state_already_used&error_description=State+has+been+used";

describe("s11 1: a browser-faithful address and StrictMode's second effect run", () => {
  it("control: a known code in the query shows its message in both runs", async () => {
    const p = await open("?error=cancelled", "", signedOutAuth);
    expect([p.first, p.second]).toEqual([[SIGNIN_ERRORS.cancelled], [SIGNIN_ERRORS.cancelled]]);
    expect(p.address).toBe("/signin?error=cancelled");
  });

  it.each([
    ["no other key", "?error=not_started"],
    ["another key beside it", "?error=not_started&utm=1"],
    ["a token-shaped key beside it", `?error=not_started&${TOKEN}=1`],
    ["the key first", "?z=1&error=not_started"],
  ])("a not_started address with a fragment error (%s): the real cause shows in both runs and the address is clean", async (_n, search) => {
    const p = await open(search, FRAGMENT, signedOutAuth);
    expect(p.first).toEqual([SIGNIN_ERRORS.expired]);
    expect(p.second).toEqual([SIGNIN_ERRORS.expired]);
    expect(p.address).toBe("/signin?error=not_started");
    expect(p.logged).not.toContain("S11_SENTINEL");
  });

  it("a plain /signin with a cancelled fragment shows cancelled in both runs and leaves /signin", async () => {
    const p = await open("", "#error=access_denied", signedOutAuth);
    expect([p.first, p.second]).toEqual([[SIGNIN_ERRORS.cancelled], [SIGNIN_ERRORS.cancelled]]);
    expect(p.address).toBe("/signin");
  });
});

describe("s11 2: nothing token-shaped survives in the address, a log or the message", () => {
  it.each([
    [`?error=${TOKEN}`, "", "/signin?error=failed"],
    [`?code=${TOKEN}&error=expired`, "", "/signin?error=expired"],
    ["", `#access_token=${TOKEN}&refresh_token=${TOKEN}&token_type=bearer&expires_in=3600`, "/signin"],
    [`?state=${TOKEN}`, `#error_description=${TOKEN}`, "/signin"],
  ])("search %s hash %s", async (search, hash, address) => {
    const p = await open(search, hash, signedOutAuth);
    expect(p.address).toBe(address);
    expect(p.address).not.toContain("S11_SENTINEL");
    expect(p.logged).not.toContain("S11_SENTINEL");
    for (const a of [...p.first, ...p.second]) expect(Object.values(SIGNIN_ERRORS)).toContain(a);
  });
});

describe("s11 3: a person signed in already is not told to press a button the page does not show", () => {
  it("control: signed out, the message shows", async () => {
    expect((await open("?error=expired", "", signedOutAuth)).second).toEqual([SIGNIN_ERRORS.expired]);
  });

  it.each([["?error=expired", ""], ["?error=not_started", FRAGMENT]])("signed in, address %s%s: no failed-sign-in message", async (search, hash) => {
    const p = await open(search, hash, signedInAuth);
    expect([p.first, p.second]).toEqual([[], []]);
  });
});

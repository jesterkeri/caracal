// Adversary s1 on the sign-in page (apps/web/src/app/signin/page.tsx, c9923fb). The real page code runs; only React
// state and effects, the browser address and the Supabase auth client are faked.
//
// Promises held to (docs/decisions.md 2026-11-30 row "Sign-in after the first live attempt"; the page header
// comment "Only fixed messages are shown"; standing rule "a page never claims what it does not know"):
//  1. A page that tells the person to "Tap Continue with Google" must have that button on screen.
//  2. The real cause Supabase put after "#" is shown (flow_state_already_used is "expired"), and the fragment is
//     cleared. A remount of the effect (React StrictMode in `next dev` runs every effect twice) must not lose it.
//  3. The row's own cause, "Supabase cannot match the attempt to this browser, sends its error after '#'", also
//     applies to the site root (route.ts: "Supabase sends some sign-in errors ... to the site root"), which sends
//     the person to /signin with no error code, so the fragment's cause is never read.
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

const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
const USER = { id: "11111111-1111-4111-8111-111111111111", email: "a@x.ng" };
const verifiedAuth = { getUser: async () => ({ data: { user: USER }, error: null }), getSession: async () => ({ data: { session: {} } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };
const signedOutAuth = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };

type El = { type?: unknown; props?: { children?: unknown; role?: string } };

/** Every text node under `node`, and every element, flattened. */
function walk(node: unknown, texts: string[], els: El[]): void {
  if (Array.isArray(node)) return void node.forEach((n) => walk(n, texts, els));
  if (typeof node === "string") return void texts.push(node);
  if (typeof node !== "object" || node === null) return;
  els.push(node as El);
  walk((node as El).props?.children, texts, els);
}

function textOf(node: unknown): string {
  const texts: string[] = [];
  walk(node, texts, []);
  return texts.join("");
}

function googleButton(tree: unknown): boolean {
  const els: El[] = [];
  walk(tree, [], els);
  return els.some((e) => e.type === "button" && textOf(e).includes("Continue with Google"));
}

function alertTexts(tree: unknown): string[] {
  const els: El[] = [];
  walk(tree, [], els);
  return els.filter((e) => e.props?.role === "alert").map((e) => textOf(e));
}

/** A mounted sign-in page: state kept in `values`, effects collected, the address held in `loc`. */
async function mount(auth: unknown, search: string, hash: string) {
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
  const loc = { replace: vi.fn(), reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search, hash };
  // The address really changes when the page clears the fragment (as a browser does).
  vi.stubGlobal("history", { replaceState: (_s: unknown, _t: string, url: string) => void (loc.hash = new URL(url, "https://caracal.test").hash) });
  vi.stubGlobal("window", { location: loc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const mod = await import("../src/app/signin/page");
  const render = () => {
    cursor = 0;
    return mod.default();
  };
  render();
  const first = effects.splice(0);
  return { render, first, loc, settle: () => new Promise((r) => setTimeout(r, 20)) };
}

describe("sign-in page: a message that points at a button must have the button", () => {
  it("control: signed out with an expired attempt, the message and the Continue with Google button are both shown", async () => {
    const p = await mount(signedOutAuth, "?error=expired", "");
    p.first.forEach((f) => f());
    await p.settle();
    const tree = p.render();
    expect(textOf(tree)).toContain(SIGNIN_ERRORS.expired);
    expect(googleButton(tree)).toBe(true);
  });

  it("signed in (the first attempt worked, a reused one came back as already used): no message may send the person to a button that is not there", async () => {
    const p = await mount(verifiedAuth, "?error=not_started", "#error=invalid_request&error_code=flow_state_already_used&error_description=State+has+already+been+used");
    p.first.forEach((f) => f());
    await p.settle();
    const tree = p.render();
    const shown = textOf(tree);
    expect(shown).toContain("Signed in as");
    // The page is in its signed-in state: Go to your wallet and Sign out. There is no Continue with Google button.
    const sendsToGoogleButton = alertTexts(tree).some((a) => a.includes("Continue with Google"));
    expect(sendsToGoogleButton && !googleButton(tree)).toBe(false);
  });
});

describe("sign-in page: the real cause survives an effect remount", () => {
  it("control: one mount with an already-used attempt after '#' shows the expired message and clears the fragment", async () => {
    const p = await mount(signedOutAuth, "?error=not_started", "#error=invalid_request&error_code=flow_state_already_used");
    p.first.forEach((f) => f());
    await p.settle();
    expect(textOf(p.render())).toContain(SIGNIN_ERRORS.expired);
    expect(p.loc.hash).toBe("");
  });

  it("React StrictMode (next dev): effect, cleanup, effect again still shows the expired message, not 'did not go through'", async () => {
    const p = await mount(signedOutAuth, "?error=not_started", "#error=invalid_request&error_code=flow_state_already_used");
    const cleanups = p.first.map((f) => f());
    cleanups.forEach((c) => typeof c === "function" && (c as () => void)());
    p.first.forEach((f) => f());
    await p.settle();
    expect(textOf(p.render())).toContain(SIGNIN_ERRORS.expired);
  });
});

describe("sign-in page: Supabase's error after '#' when the site root sent the person here", () => {
  it("control: the callback's not_started with the same fragment shows the cause", async () => {
    const p = await mount(signedOutAuth, "?error=not_started", "#error=access_denied&error_code=signup_disabled");
    p.first.forEach((f) => f());
    await p.settle();
    expect(textOf(p.render())).toContain(SIGNIN_ERRORS.failed);
  });

  it("the root route sends /signin with no error code, so the fragment's cause is shown (or at least a message)", async () => {
    // What src/app/route.ts answers for `/` with only a fragment (the server never sees it): /signin, no error code.
    const { signinUrl } = await import("../src/lib/auth/signin-errors");
    const to = signinUrl("https://caracal.test", null);
    expect(to.search).toBe("");
    const p = await mount(signedOutAuth, to.search, "#error=invalid_request&error_code=flow_state_already_used&error_description=State+has+already+been+used");
    p.first.forEach((f) => f());
    await p.settle();
    expect(textOf(p.render())).toContain(SIGNIN_ERRORS.expired);
  });
});

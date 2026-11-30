// Adversary s3 on the sign-in page (apps/web/src/app/signin/page.tsx, e7e9ca5). The real page code runs; only React
// state and effects, the browser address and the Supabase auth client are faked.
//
// Promise held to (page header comment on the effect, "Only its error fields are read (never a token), and the
// fragment is cleared from the address"; the goal "the page never crashes and always offers a way forward"):
// when the browser refuses to clear the fragment (history.replaceState throws a SecurityError, as it does in a
// sandboxed frame or past Safari's rate limit), the page still checks the sign-in and shows its message. The same
// class was closed for window.open (c36) and for blocked storage (r4n).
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
const signedOutAuth = { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };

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

/** Mounts the real page; `replaceState` stands in for the browser's history.replaceState. */
async function mount(search: string, hash: string, replaceState: () => void) {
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
  const loc = { reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search, hash };
  vi.stubGlobal("history", { replaceState });
  vi.stubGlobal("window", { location: loc, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const mod = await import("../src/app/signin/page");
  const render = () => {
    cursor = 0;
    return mod.default();
  };
  render();
  return { render, effects: effects.splice(0), settle: () => new Promise((r) => setTimeout(r, 20)) };
}

describe("s3: a browser that refuses history.replaceState does not stop the sign-in page", () => {
  it("control: replaceState works, the fragment's cause is shown", async () => {
    const p = await mount("?error=not_started", "#error=invalid_request&error_code=flow_state_already_used", () => {});
    p.effects.forEach((f) => f());
    await p.settle();
    expect(alerts(p.render())).toEqual([SIGNIN_ERRORS.expired]);
  });

  it("replaceState throws a SecurityError: the effect must not throw, and the page still shows the cause", async () => {
    const p = await mount("?error=not_started", "#error=invalid_request&error_code=flow_state_already_used", () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    // An effect that throws unmounts the page (no error boundary): the person sees Next's error screen, no sign-in.
    expect(() => p.effects.forEach((f) => f())).not.toThrow();
    await p.settle();
    expect(alerts(p.render())).toEqual([SIGNIN_ERRORS.expired]);
  });
});

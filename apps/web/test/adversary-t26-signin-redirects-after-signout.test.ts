// Adversary t26: /signin's kit check (signin/page.tsx kitHoldsWallet, up to 10 s) runs while the page shows "Checking your
// sign-in..." with a Sign out button. The check's result is applied with only `if (gone)` between the await and
// window.location.replace("/home"): the page's own sign-out counter (signOutsHere), which the other branch of that same
// .then() honours ("a sign-in check that began before one is out of date when it ends"), is not consulted.
//
// Spec: "a signed-in person whose wallet is bound to this account in this browser AND still held by the passkey kit goes to
// Home; anyone else stays on /signin with the right controls." A person who pressed Sign out and whose sign-out succeeded
// is signed out: they must stay on /signin (signed-out state, Continue with Google), not be sent to /home.
// Real: the SignIn page effect, signOut handler, wallet-binding. Faked: React state hooks (as the u4 test), the Supabase
// client, and the kit, whose connectWallet() answers a saved wallet only after 200 ms (a slow restore).
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

type El = { type: unknown; props: Record<string, unknown> };
function walk(node: unknown, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => walk(n, pred, out));
  else if (typeof node === "object" && node !== null) {
    const el = node as El;
    if (el.props) {
      if (pred(el)) out.push(el);
      walk(el.props.children, pred, out);
    }
  }
  return out;
}
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join("") : typeof n === "string" ? n : typeof n === "object" && n !== null ? text((n as El).props?.children) : "");

const noEvents = () => ({ data: { subscription: { unsubscribe() {} } } });
const USER = { id: "11111111-1111-4111-8111-111111111111", email: "a@x.ng" };
const verifiedAuth = { getUser: async () => ({ data: { user: USER }, error: null }), getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }), onAuthStateChange: noEvents };
const WALLET = "C" + "A".repeat(55);

async function open(pressSignOut: boolean) {
  const effects: (() => unknown)[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return { ...actual, default: actual, useState: (init: unknown) => [init, () => {}], useEffect: (fn: () => unknown) => void effects.push(fn) };
  });
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: verifiedAuth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({
    HTTPS_RPC_REQUIRED: "x",
    getKit: () => Promise.resolve({ disconnect: async () => {}, connectWallet: () => new Promise((r) => setTimeout(() => r({ contractId: WALLET }), 200)) }),
  }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const replace = vi.fn();
  const stored: Record<string, string> = { "caracal.walletOwner": USER.id };
  vi.stubGlobal("history", { replaceState() {} });
  vi.stubGlobal("window", {
    location: { replace, reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search: "", hash: "" },
    localStorage: { getItem: (k: string) => stored[k] ?? null, setItem() {}, removeItem: (k: string) => void delete stored[k] },
  });
  const mod = await import("../src/app/signin/page");
  const tree = mod.default();
  effects.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 30));
  if (pressSignOut) {
    // While "Checking your sign-in..." is shown, the page offers Sign out of this browser: press it.
    const btn = walk(tree, (e) => e.type === "button" && text(e.props.children).includes("Sign out"))[0]!;
    expect(btn).toBeDefined();
    await (btn.props.onClick as () => Promise<void>)();
    expect(stored["caracal.walletOwner"]).toBeUndefined();
  }
  await new Promise((r) => setTimeout(r, 400));
  return { replace };
}

describe("/signin kit check outlived by the person's own sign-out", () => {
  it("control: no sign-out, the slow kit answers, they go to Home", async () => {
    const p = await open(false);
    expect(p.replace).toHaveBeenCalledWith("/home");
  });
  it("they pressed Sign out while it was checking and it succeeded: they are not sent to Home", async () => {
    const p = await open(true);
    expect(p.replace).not.toHaveBeenCalledWith("/home");
  });
});

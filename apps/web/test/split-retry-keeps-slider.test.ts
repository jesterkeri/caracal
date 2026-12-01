// Try again keeps the split slider (adversary v8's fix, checked on the real hook). use-money.ts retry used to set the
// split read back to "loading" with the payments, so Money's slider (drawn under "This did not load") went away and
// what the person set on it was lost; a split already read now stays while it is read again.
// Real: MoneyPage and the real useMoney hook (run as functions, effects run by hand). Faked as in adversary-v4: React's
// hooks (slot list, d1 harness), the wallet restore, the kit, the chain read, the payments request (fails), today.
import { afterEach, describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { componentNamed, mount } from "./adversary-d1-harness";

const effects = vi.hoisted(() => ({ list: [] as (() => unknown)[] }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return {
    ...real,
    useState: fakeUseState,
    useMemo: <T,>(f: () => T) => f(),
    useCallback: <T,>(f: T) => f,
    useEffect: (f: () => unknown) => void effects.list.push(f),
  };
});
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});
vi.mock("@/lib/supabase/env", () => ({ supabaseEnvOrNull: () => ({ url: "https://x.test", key: "k" }) }));
vi.mock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: {} }) }));
vi.mock("@/lib/auth/account", () => ({ followAccount: () => () => {} }));
vi.mock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: async () => ({ rpc: {} }) }));
vi.mock("@/lib/split/restore", () => ({
  restoreWallet: async () => ({ kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: "CWALLETV4SPLITLINKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }),
}));
vi.mock("@/lib/split/actions", async (orig) => {
  const real = await orig<typeof import("@/lib/split/actions")>();
  const U = (n: number) => BigInt(n) * BigInt(10_000_000);
  return {
    ...real,
    loadSplit: async () => ({ kind: "present", split: "CSPLITV4", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: "CW", token: "CUSDC", taxBps: 1000, goalBps: 2000 } }),
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  effects.list.length = 0;
});

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

type Node = { type?: unknown; props?: { children?: unknown; onClick?: () => void } };
function buttonWith(node: unknown, text: string): Node | undefined {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = buttonWith(n, text);
      if (f) return f;
    }
    return undefined;
  }
  if (typeof node !== "object" || node === null) return undefined;
  const n = node as Node;
  const t = (x: unknown): string => (typeof x === "string" ? x : Array.isArray(x) ? x.map(t).join("") : typeof x === "object" && x !== null ? t((x as Node).props?.children) : "");
  if (n.type === "button" && t(n.props?.children).includes(text) && typeof n.props?.onClick === "function") return n;
  return buttonWith(Object.values(n.props ?? {}), text);
}

describe("Try again on Money with the payments failed", () => {
  it("the split slider stays on the page while the reads are made again", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: false, json: async () => ({ error: "Your payments could not be read just now." }) }));
    const store = new Map<string, string>();
    vi.stubGlobal("window", { location: { hash: "#savings", search: "", replace: () => {} }, localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
    const render = mount(MoneyPage as (p: unknown) => unknown, {});
    render();
    for (const f of effects.list.splice(0)) f();
    await flush();
    const before = render();
    expect(componentNamed(before, "SplitEditor"), "control: the slider is drawn under the failure").toBeDefined();
    const again = buttonWith(before, "Try again");
    expect(again, "control: Try again is on the page").toBeDefined();
    again!.props!.onClick!();
    expect(componentNamed(render(), "SplitEditor"), "Try again took the slider away").toBeDefined();
  });
});

// Adversary v4 (9ec501e): "Change your split" on /split is a link to /money#split, and the owner's words are "only the
// slider is needed for changing split". The slider needs only the chain's read of the split, and Money is meant to open
// it "whatever else on Money is loading". But useMoney sets the split read and the payments read together, after
// Promise.all of both (lib/money/use-money.ts), so while the payments service is still answering (up to
// EARNINGS_TIMEOUT_MS = 2 minutes) `split` is still "loading", Money's `config` is null and its `splitAlone` slider (the
// v2 fix for a loading payments read, app/money/page.tsx) is null too: that branch can never be reached with the real
// hook. The person who followed the link waits on a spinner, with no slider, for as long as the payments take.
//
// Spec: brief "/money#split opens Savings with the slider open, scrolled to, whatever else on Money is loading, failed
// or damaged"; the owner's "only the slider is needed for changing split".
// A fix that shows the slider as soon as the chain read is in (in the hook or in the page) passes this test.
//
// Real: MoneyPage and the real useMoney hook (run as functions, effects run by hand), lib/money, lib/split.
// Faked: React's useState/useMemo/useEffect/useCallback (slot list, d1 harness), the wallet restore, the passkey kit, the
// chain read (a split already on chain), the payments request (never answers within the test), the snackbar, today.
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

describe("Change your split (/money#split) while the payments service is still answering", () => {
  it("control: once the payments have answered too, the slider is on the page (the harness works)", async () => {
    const outcome = { status: "ok", splitContract: "CSPLITV4", payments: [], today: { rate: "1500.00", day: "2026-11-30" }, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true };
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => outcome }));
    vi.stubGlobal("window", { location: { hash: "#split", search: "", replace: () => {} }, localStorage: undefined });
    const render = mount(MoneyPage as (p: unknown) => unknown, {});
    render();
    for (const f of effects.list.splice(0)) f();
    await flush();
    expect(componentNamed(render(), "SplitEditor")).toBeDefined();
  });
  it("the chain has answered and the payments have not: the slider is on the page", async () => {
    // The payments request is sent and does not answer (the service is slow; the page waits up to 2 minutes for it).
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    vi.stubGlobal("window", { location: { hash: "#split", search: "", replace: () => {} }, localStorage: undefined });
    const render = mount(MoneyPage as (p: unknown) => unknown, {});
    render();
    for (const f of effects.list.splice(0)) f();
    await flush();
    const out = render();
    expect(componentNamed(out, "SplitEditor"), "a spinner and no slider while the payments are read").toBeDefined();
  });
});

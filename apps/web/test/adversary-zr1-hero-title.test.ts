// Adversary zr1: the Safe to spend hero card's title when the card has no current estimate and no figure.
// Spec: "Safe to spend" as the card's title appears ONLY when a current estimate lets Safe to spend be worked out.
// Real: HomePage. Faked as in codex-design-r1.test.ts (hooks, useMoney state, date, storage).
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS, type TaxSeen } from "../src/lib/money/plans";
import { all, mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown, today: "2026-11-30" }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => state.today, useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});
vi.mock("@/lib/auth/wallet-binding", async (orig) => {
  const real = await orig<typeof import("@/lib/auth/wallet-binding")>();
  const { memStore } = await import("./adversary-d1-harness");
  return { ...real, browserStore: memStore() };
});

const WALLET = "CWALLETADVERSARYZR1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

function money(o: { taxSeen: TaxSeen | null; rate: boolean; plansOk: boolean }) {
  const rate = { rate: "1500.00", day: state.today };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITZR1", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(500) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITZR1", payments: [], today: o.rate ? rate : null, coverage: { fromLedger: 1, from: "2026-11-01T00:00:00Z", toLedger: 2, to: `${state.today}T00:00:00Z` }, complete: true } },
    plans: o.plansOk ? { ok: true, plans: EMPTY_PLANS } : { ok: false, message: "unreadable" },
    taxSeen: o.taxSeen,
    savePlans: () => true,
    retry: () => {},
  };
}
const home = () => mount(HomePage as (p: unknown) => unknown, {})();
const label = (tree: unknown) => text(all(tree as Parameters<typeof all>[0]).find((e) => e.props.className === "hero-label")!);

beforeEach(() => {
  state.today = "2026-11-30";
  (globalThis as unknown as { history: unknown }).history = { replaceState: () => {} };
});

describe("adversary zr1: the hero card is titled Safe to spend only when Safe to spend can be worked out", () => {
  it("plans unreadable, no estimate: the card shows no figure, so it is not titled Safe to spend", () => {
    money({ taxSeen: null, rate: true, plansOk: false });
    const tree = home();
    expect(text(tree)).toContain("could not be read");
    expect(label(tree)).not.toBe("Safe to spend");
  });
  it("rate unreadable, no estimate: the card shows no figure, so it is not titled Safe to spend", () => {
    money({ taxSeen: null, rate: false, plansOk: true });
    const tree = home();
    expect(label(tree)).not.toBe("Safe to spend");
  });
});

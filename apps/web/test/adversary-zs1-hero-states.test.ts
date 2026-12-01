// Adversary zs1: the Safe to spend hero card across tax-estimate and rate states.
// Spec: Spend pot balance without a current estimate; Safe to spend only with one; no figure that is not what it is labelled.
// Real: HomePage. Faked as in codex-design-r1.test.ts (hooks, useMoney state, date, storage).
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS, type TaxSeen } from "../src/lib/money/plans";
import { all, mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown, today: "2026-11-30", rate: "1500.00" }));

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

const WALLET = "CWALLETADVERSARYZS1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

function money(o: { taxSeen: TaxSeen | null }) {
  const rate = { rate: state.rate, day: state.today };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITZS1", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(500) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITZS1", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-11-01T00:00:00Z", toLedger: 2, to: `${state.today}T00:00:00Z` }, complete: true } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: o.taxSeen,
    savePlans: () => true,
    retry: () => {},
  };
}
const home = () => mount(HomePage as (p: unknown) => unknown, {})();
const hero = (tree: unknown) => text(all(tree as Parameters<typeof all>[0]).find((e) => e.props.className === "hero")!);
const CURRENT: TaxSeen = { totalKobo: BigInt(0), asOf: "2026-11-29T00:00:00Z", through: "2026-12-30T00:00:00Z", taxYear: 2026 };

beforeEach(() => {
  state.today = "2026-11-30";
  state.rate = "1500.00";
  (globalThis as unknown as { history: unknown }).history = { replaceState: () => {} };
});

describe("adversary zs1: hero card states", () => {
  it("current estimate: Safe to spend titled", () => {
    money({ taxSeen: CURRENT });
    expect(hero(home())).toContain("Safe to spend");
  });
  it("no estimate: Spend pot balance, no tax prompt, no Safe to spend", () => {
    money({ taxSeen: null });
    const t = hero(home());
    expect(t).toContain("Spend pot balance");
    expect(t).not.toContain("Estimate your tax");
    expect(t).not.toContain("Safe to spend");
  });
});

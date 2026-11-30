// Adversary d12 (3): "saved this month" and Safe to spend's goal hold-back treat money that arrived this month before the
// RPC's history window as if it never arrived.
//
// The payments route reads only the events the RPC still keeps (about 7 days on testnet, lib/tax/chain-payments.ts
// header "Coverage"; `complete` is false for a contract older than that). The Money page builds the month's Goal
// arrivals (`goalThisMonth(pays, today)`, page.tsx) from that list alone and never looks at `complete` or
// `coverage.from`, so on 20 Nov, with the window starting 13 Nov, a payment that put 500 USDC in the Goal pot on 2 Nov
// is not counted. goalMonth (lib/money/math.ts) then works the need from the whole 500 in the pot ("the pot as the
// month began"): the goal (1,000 USDC by 31 Jan, two months left) shows "0.00 USDC saved this month, 250.00 USDC to go"
// and Safe to spend holds 250 USDC back for it. Had the 500 arrived on 2 Nov the figures would be 500 saved, 0 to go;
// the page has no way to tell and says nothing of it, although its own list below says "None of the payments Caracal
// can read just now added to it". The Earnings hero does carry the window note; this figure, which moves Safe to spend,
// does not.
//
// Promise: standing product rule "a page never claims what it does not know"; lib/money/math.ts goalMonth header ("This
// month's Goal arrivals count toward this month's need once"); task goal 1 (a goal's monthly need, Safe to spend).
//
// Real: MoneyPage and SavingsTab (run as functions through the d1 harness), lib/money. Faked: React's useState and
// useMemo, the useMoney hook (fixed state), today's date, the snackbar hook, window.location.
import { beforeEach, describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import type { Plans } from "../src/lib/money/plans";
import { componentNamed, mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-20", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD12SAVINGSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-20" };
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: U(1000), by: "2027-01-31", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };

function savingsWords(complete: boolean) {
  (globalThis as unknown as { window: unknown }).window = { location: { hash: "#savings" } };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD12", ledger: 100, pots: { tax: BigInt(0), goal: U(500), spend: U(2000) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    // The list holds nothing: the window starts on 13 Nov and no payment came in since.
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD12", payments: [], today: RATE, coverage: { fromLedger: 1, from: "2026-11-13T00:00:00Z", toLedger: 2, to: "2026-11-20T00:00:00Z" }, complete } },
    plans: { ok: true, plans },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  const page = mount(MoneyPage as (p: unknown) => unknown, {})();
  const tab = componentNamed(page, "SavingsTab")!;
  return text(mount(tab.type as (p: unknown) => unknown, tab.props)());
}

beforeEach(() => {
  (globalThis as unknown as { history: unknown }).history = { replaceState: () => {} };
});

describe("adversary d12: Savings does not state this month's saving from a list that starts mid-month", () => {
  it("control: the whole history was read and holds no payment this month, so 0 saved and 250 to go is right", () => {
    expect(savingsWords(true)).toContain("0.00USDC saved this month, 250.00 USDC to go");
  });

  it("control: the page admits it cannot see what put the 500 in the pot", () => {
    expect(savingsWords(false)).toContain("None of the payments Caracal can read just now added to it");
  });

  it("a history that starts on 13 Nov (complete: false): it does not state '0.00 USDC saved this month, 250.00 USDC to go'", () => {
    expect(savingsWords(false)).not.toContain("0.00USDC saved this month, 250.00 USDC to go");
  });
});

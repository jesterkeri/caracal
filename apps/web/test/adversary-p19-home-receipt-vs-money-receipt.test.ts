// Adversary p19 (Home and Money, 24bf562): with Show amounts in set to USDC, Home's "How it adds up" and Money > Spending's
// "How it's worked out" print two different figures for the same held-back money, from the same inputs.
//
// Both receipts call receiptUnits (lib/money/math.ts) to put the cent that makes the rows add up somewhere, but they pass
// different `keep` masks: Money keeps the Subscriptions row at its own cents (spending-tab.tsx: [false, true, true, false]),
// Home lets it move (home/page.tsx HELD_KEEP: [false, false, true, false]). So for one Spend pot of 10.006 USDC at CBN 1,500.00,
// one bill of N5,000 a month and one subscription of N5,001 a month:
//   Money:  Bills -3.34 USDC, Subscriptions -3.33 USDC   (Subscriptions is also 3.33 on Money's own Subscriptions tab)
//   Home:   Bills -3.33 USDC, Subscriptions -3.34 USDC
// Both add up to 6.67 and to 3.34 left, so each is internally consistent; they disagree with each other.
//
// Promise: docs/decisions.md 1 Dec, the port's promise that a figure on Home does not "disagree with ... the same figure
// elsewhere" and that amounts shown in USDC agree with the lines beside them (p11, p12 rows: "Money's Spending receipt ... uses
// the same helper"). A fix makes both pages pass one mask (or one shared helper), and this test then passes.
//
// Real: HomePage (HowItAddsUp, through the d1 harness), SpendingTab, lib/money. Faked: React's useState and useMemo, the
// useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { SpendingTab } from "../src/app/money/spending-tab";
import type { EarningPayment } from "../src/lib/money/earnings";
import { safeToSpend, type Bill, type Sub } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { all, componentNamed, find, mount, text, type El } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-29", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP19RECEIPTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = "1500.00";
const DAY_RATE = { rate: RATE, day: TODAY };
const SPEND = BigInt(100_060_000); // 10.0060000 USDC
const bill: Bill = { id: "b1", name: "Rent", kobo: BigInt(500_000), every: "month", due: "2026-12-05" };
const sub: Sub = { id: "s1", name: "Music", cur: "ngn", amount: BigInt(500_100), every: "month", renew: "2026-12-05" };
const plans: Plans = { ...EMPTY_PLANS, bills: [bill], subs: [sub] };
const safe = safeToSpend({ spendUnits: SPEND, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [bill], subs: [sub], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY })!;

const payment: EarningPayment = {
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date: "2026-11-20",
  occurredAt: "2026-11-20T10:00:00Z",
  amount: "100.0000000",
  goal: "0.0000000",
  tax: "0.0000000",
  from: "GPAYERP19RECEIPTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-1",
  rate: DAY_RATE,
};

const isBoth = (e: El) => typeof e.type === "function" && (e.type as { name: string }).name === "Both";
const usdcOfBoth = (both: El) => text(((both.type as (p: unknown) => El)(both.props)).props.usdc);
const usdcOfAmt = (amt: El) => text(amt.props.usdc);
const isAmt = (e: El) => typeof e.type === "function" && (e.type as { name: string }).name === "Amt";

/** Home's sheet rows by name: the USDC half of each held-back row's figure. */
function homeRows(): Record<string, string> {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP19", ledger: 100, pots: { tax: BigInt(0), goal: BigInt(0), spend: SPEND }, config: { owner: WALLET, token: "CUSDC", taxBps: 0, goalBps: 0 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP19", payments: [payment], today: DAY_RATE, coverage: { fromLedger: 1, from: "2026-11-22T00:00:00Z", toLedger: 2, to: "2026-11-29T00:00:00Z" }, complete: true } },
    plans: { ok: true, plans },
    taxSeen: { totalKobo: BigInt(0), asOf: "2026-11-29T00:00:00.000Z", through: "2026-11-29T00:00:00.000Z" },
    savePlans: () => true,
    retry: () => {},
  };
  const tree = mount(HomePage as (p: unknown) => unknown, {})();
  const sheet = componentNamed(tree, "HowItAddsUp")!;
  const rendered = (sheet.type as (p: unknown) => unknown)(sheet.props);
  const out: Record<string, string> = {};
  for (const row of all(rendered).filter((e) => e.type === "a" && String(e.props.className).startsWith("sts-row"))) {
    const name = text(find(row, (e) => e.type === "b")!);
    out[name] = usdcOfAmt(all(row).find(isAmt)!);
  }
  return out;
}

/** Money's receipt rows by name. */
function moneyRows(): Record<string, string> {
  const tab = mount(SpendingTab, { today: TODAY, rate: DAY_RATE, plans, spendUnits: SPEND, safe, taxSeen: null, onBill: () => {}, onSub: () => {} })();
  const section = find(tab, (e) => e.type === "section" && e.props["aria-labelledby"] === "ca-h")!;
  const out: Record<string, string> = {};
  for (const row of all(section).filter((e) => e.props.role === "row")) {
    const both = all(row).find(isBoth);
    if (!both) continue;
    const name = text(find(row, (e) => e.type === "b")!);
    out[name] = usdcOfBoth(both);
  }
  return out;
}

describe("adversary p19: Home's receipt and Money's receipt say the same held-back figures in USDC", () => {
  it("control: each receipt adds up (6.67 held back, 3.34 left of 10.01) and reads Bills and Subscriptions", () => {
    for (const rows of [homeRows(), moneyRows()]) {
      expect(Object.keys(rows)).toEqual(expect.arrayContaining(["Bills", "Subscriptions"]));
      const n = (s: string) => Number(s.replace(/[^0-9.]/g, ""));
      expect(Math.round((n(rows["Bills"]!) + n(rows["Subscriptions"]!)) * 100)).toBe(667);
    }
  });

  it("Bills and Subscriptions are the same USDC figures on Home as on Money", () => {
    const home = homeRows();
    const money = moneyRows();
    expect({ Bills: home["Bills"], Subscriptions: home["Subscriptions"] }).toEqual({ Bills: money["Bills"], Subscriptions: money["Subscriptions"] });
  });
});

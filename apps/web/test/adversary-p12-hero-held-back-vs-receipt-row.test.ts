// Adversary p12: with Show amounts in USDC, Money > Spending says two different figures for the same held-back money.
// The hero's line "<n> held back for bills and subscriptions" is the bills' own share converted once (build 651a990 and now),
// while the "How it's worked out" receipt (receiptUnits, adversary p11) moves a cent onto the Bills row so the table adds up.
// One bill of N5,000 a month at CBN 1500.00 is 3.3333333 USDC; with 10.006 USDC in Spend the hero says "3.33 USDC" held back
// and the receipt's Bills row says "3.34 USDC", beside each other on the same tab. At 651a990 both said 3.33.
//
// Promise: the 2026-12-01 row "Adversary p11" in docs/decisions.md ("in USDC the receipt adds up to the cent") and the port's
// promise that amounts shown in USDC agree with the lines beside them. A fix makes the hero's held-back figure the receipt's
// Bills plus Subscriptions rows (or shows the same cent in both) and passes this test.
//
// Real: SpendingTab (run as a function through the d1 harness; `Both` called as a function), lib/money. Faked: useState.
import { describe, expect, it, vi } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { safeToSpend, type Bill } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { all, find, mount, text, type El } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-29";
const RATE = "1500.00";
const SPEND = BigInt(100_060_000); // 10.006 USDC
const bill: Bill = { id: "b1", name: "Rent", kobo: BigInt(500_000), every: "month", due: "2026-12-05" };

function tab() {
  const plans: Plans = { ...EMPTY_PLANS, bills: [bill] };
  const safe = safeToSpend({ spendUnits: SPEND, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [bill], subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY });
  return mount(SpendingTab, { today: TODAY, rate: { rate: RATE, day: TODAY }, plans, spendUnits: SPEND, safe, taxSeen: null, onBill: () => {}, onSub: () => {} })();
}

/** The USDC half of a `Both` element. */
function usdcOf(both: El): string {
  const amt = (both.type as (p: unknown) => El)(both.props);
  return text(amt.props.usdc);
}
const isBoth = (e: El) => typeof e.type === "function" && (e.type as { name: string }).name === "Both";

describe("adversary p12: Spending in USDC, hero held back against the receipt", () => {
  it("the hero's held-back figure is the receipt's Bills row (one bill, no subscriptions, goals or tax)", () => {
    const t = tab();
    const stat = find(t, (e) => typeof e.props.className === "string" && e.props.className.includes("iv-stat"))!;
    const hero = usdcOf(all(stat).find(isBoth)!);
    const section = find(t, (e) => e.type === "section" && e.props["aria-labelledby"] === "ca-h")!;
    const row = all(section).find((e) => e.props.role === "row" && text(e).includes("Bills"))!;
    const bills = usdcOf(all(row).find(isBoth)!);
    expect(bills).toBe(hero);
  });
});

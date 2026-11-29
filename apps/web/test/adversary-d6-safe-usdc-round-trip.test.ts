// Adversary d6 (3): with nothing held back, Safe to spend in USDC is less than the Spend pot it is "of". Safe to spend
// is worked out in kobo (rounded once to the kobo) and the Spending tab shows it in USDC by converting those kobo back
// (spending-tab.tsx `koboUnits(s.safeKobo, r.rate)`), so the rounding to the kobo comes back as a USDC difference.
// A Spend pot of 12.345 USDC at N1,500.50 a dollar, with no bills, subscriptions, goals or tax, reads
// "12.34 USDC of the 12.35 USDC in your Spend pot": one cent short of money that nothing is holding back.
//
// Promise: task spec goal 1 (a USDC conversion on screen is wrong) and "a page never claims what it does not know":
// with no held-back amount the safe figure and the pot are the same money. A fix keeps the USDC figure exact when
// nothing is held back (or derives it from the pot less what is held, in USDC), and passes this test.
//
// Real: SpendingTab (run as a function through the d1 harness), lib/money/math, lib/money/format. Faked: React's
// useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { safeToSpend } from "../src/lib/money/math";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-29";

/** The hero's Safe to spend in USDC, and the Spend pot it is shown beside, for a pot of `spend` units and nothing held back. */
function heroUsdc(spend: bigint, rate: string): { safe: string; pot: string } {
  const safe = safeToSpend({ spendUnits: spend, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate, today: TODAY });
  const tree = mount(SpendingTab, { today: TODAY, rate: { rate, day: TODAY }, plans: EMPTY_PLANS, spendUnits: spend, safe, taxSeen: null, onBill: () => {}, onSub: () => {} })();
  const amts = find(tree, (e) => "ngn" in e.props && "usdc" in e.props && !("swap" in e.props))!;
  const sub = find(tree, (e) => "swap" in e.props && "usdc" in e.props)!;
  return { safe: text(amts.props.usdc), pot: text(sub.props.usdc) };
}

describe("adversary d6: Safe to spend in USDC is the pot when nothing is held back", () => {
  it("control: a 100 USDC pot at N1,500.00 reads 100.00 USDC safe of 100.00 USDC", () => {
    const { safe, pot } = heroUsdc(BigInt(1_000_000_000), "1500.00");
    expect(safe).toContain("100.00");
    expect(pot).toContain("100.00 USDC in your Spend pot");
  });

  it("a 12.345 USDC pot at N1,500.50 does not read one cent short with nothing held back", () => {
    const { safe, pot } = heroUsdc(BigInt(123_450_000), "1500.50");
    expect(pot).toContain("12.35 USDC in your Spend pot");
    expect(safe).toContain("12.35");
  });
});

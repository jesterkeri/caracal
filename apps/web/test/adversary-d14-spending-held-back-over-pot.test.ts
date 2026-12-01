// Adversary d14 (2): the Spending tab's hero says "N held back for bills and subscriptions" with the full month's
// share of the bills, also when the Spend pot is far smaller than that. Money held back lives in the Spend pot
// ("Held back money stays in your Spend pot", the tab's own note), so it cannot be more than the pot holds.
//
// Home's card says only what the pot actually holds back (docs/decisions.md d2 (4): "Home's 'set aside in Spend' is now
// what the Spend pot actually holds back (Spend less Safe to spend), never more than the pot"). With a Spend pot of
// 2 USDC (N3,000 at N1,500) and a N50,000 rent bill, the Spending hero beside "Safe to spend N0.00 ... of the N3,000.00
// in your Spend pot" says "N50,000.00 held back for bills and subscriptions": N47,000 more than exists to hold.
//
// Real: SpendingTab (run as a function through the d1 harness), lib/money/math safeToSpend. Faked: React's useState.
import { describe, expect, it, vi } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { safeToSpend } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { find, mount, text, type El } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-30";
const RATE = "1500.00";
const cls = (e: El, c: string) => typeof e.props.className === "string" && e.props.className.split(" ").includes(c);

/** The kobo amount the hero's "held back" line draws (its Both component's `k`), or null when there is no such line. */
function heldBackKobo(spendUnits: bigint, billKobo: bigint): bigint | null {
  const plans: Plans = { ...EMPTY_PLANS, bills: [{ id: "b1", name: "Rent", kobo: billKobo, every: "month", due: "2026-12-01" }] };
  const safe = safeToSpend({ spendUnits, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: plans.bills, subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY });
  const tab = mount(SpendingTab, { today: TODAY, rate: { rate: RATE, day: TODAY }, plans, spendUnits, safe, taxSeen: null, onBill: () => {}, onSub: () => {} })();
  const stat = find(tab, (e) => cls(e, "iv-stat") && /held back/.test(text(e)));
  if (!stat) return null;
  const k = find(stat, (e) => typeof e.props.k === "bigint")?.props.k;
  return typeof k === "bigint" ? k : null;
}

describe("adversary d14: 'held back' on the Spending hero is not more than the Spend pot", () => {
  it("control: the pot (2,000 USDC = N3,000,000) covers the N50,000 bill, so N50,000.00 held back is true", () => {
    expect(heldBackKobo(BigInt(20_000_000_000), BigInt(5_000_000))).toBe(BigInt(5_000_000));
  });

  it("a 2 USDC pot (N3,000.00 = 300,000 kobo) with a N50,000 bill does not say more than the pot is held back", () => {
    const k = heldBackKobo(BigInt(20_000_000), BigInt(5_000_000));
    // Either the line is gone or reworded (it needs, not holds), or it shows at most what the pot has.
    if (k !== null) expect(k <= BigInt(300_000)).toBe(true);
  });
});

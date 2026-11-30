// Adversary d17 (1): the Subscriptions row of Spending's "How it's worked out" table shows its USDC face by converting
// the kept kobo back to USDC (spending-tab.tsx `<Both k={s.subsKobo} .../>` with no `units`, which calls koboToUnits),
// the round trip adversary d6 (3) and d7 (1) removed from the hero, the Spend pot row and the closing row but left in
// the Subscriptions row (and in the Your goals row, and the Subscriptions card's monthly total). A dollar subscription
// is held back in USDC ("Dollar subscriptions are held back in USDC", spending-tab.tsx), so its USDC figure is exact.
// A yearly 60.06 USD subscription is 5.005 USDC a month. At CBN 1610.55 the row's own words say "5.01 USDC a month"
// and the amount beside them, with Profile > Show amounts in USDC, says "5.00 USDC": one row, two figures, a cent apart.
//
// Promise: docs/decisions.md row "Adversary d7" (1) "both rows now use the exact units" / row "Adversary d6" (3) "Safe to
// spend in USDC ... converted ... never a cent off from converting kobo back"; task spec goal 1 (a USDC conversion on
// screen is wrong). A fix shows the subscription's own USDC (exact units) in that row and passes this test.
//
// Real: SpendingTab (run as a function through the d1 harness; the `Both` pieces are called as functions), lib/money.
// Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { safeToSpend, type Sub } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { all, find, mount, text, type El } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-29";
const RATE = "1610.55";
const SPEND = BigInt(1_000_000_000); // 100 USDC

/** A USD subscription of `amount` smallest units, every `every`. */
const sub = (amount: bigint, every: "month" | "year"): Sub => ({ id: "s1", name: "Tool", cur: "usd", amount, every, renew: "2026-12-05" });

/** The Spending tab with `subs`, as the page builds it. */
function tab(subs: Sub[]) {
  const plans: Plans = { ...EMPTY_PLANS, subs };
  const safe = safeToSpend({ spendUnits: SPEND, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [], subs, taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY });
  return mount(SpendingTab, { today: TODAY, rate: { rate: RATE, day: TODAY }, plans, spendUnits: SPEND, safe, taxSeen: null, onBill: () => {}, onSub: () => {} })();
}

/** The Subscriptions row of the table. */
const subsRow = (tree: unknown): El => {
  const section = find(tree, (e) => e.type === "section" && e.props["aria-labelledby"] === "ca-h")!;
  return all(section).find((e) => e.props.role === "row" && text(e).includes("Subscriptions"))!;
};

/** The USDC text of the row's amount (`Both` is a small function component: call it and read the `usdc` half). */
function usdcOf(r: El): string {
  const both = find(r, (e) => typeof e.type === "function" && (e.type as { name: string }).name === "Both")!;
  const amt = (both.type as (p: unknown) => El)(both.props);
  return text(amt.props.usdc);
}

describe("adversary d17: the Subscriptions row agrees with itself in USDC", () => {
  it("control: a monthly 10 USDC subscription says 10.00 USDC on both sides of the row", () => {
    const r = subsRow(tab([sub(BigInt(100_000_000), "month")]));
    expect(text(r)).toContain("10.00 USDC a month");
    expect(usdcOf(r)).toBe("10.00 USDC");
  });

  it("a yearly 60.06 USD subscription (5.005 USDC a month): the amount beside '5.01 USDC a month' is 5.01 USDC, not 5.00", () => {
    const r = subsRow(tab([sub(BigInt(600_600_000), "year")]));
    expect(text(r)).toContain("5.01 USDC a month"); // the row's own words: the subscription's monthly share
    expect(usdcOf(r)).toBe("5.01 USDC");
  });
});

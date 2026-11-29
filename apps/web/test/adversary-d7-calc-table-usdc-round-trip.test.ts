// Adversary d7 (1): the Spending tab's "How it's worked out" table still shows its USDC figures by converting kobo back
// to USDC, the round trip adversary d6 (3) removed from the hero. In the "Spend pot" row (spending-tab.tsx
// `<Both k={s.spendKobo} .../>`, which calls koboToUnits) and in the closing "Safe to spend" row (`<Both k={s.safeKobo}
// .../>`) the rounding to the kobo comes back as a USDC difference, so with Profile > Show amounts in USDC:
//   (a) the Spend pot row says "10.05 USDC at N1,455.12" on its left and "10.04 USDC" on its right, for a pot of
//       10.0450000 USDC (the hero beside it says "of the 10.05 USDC in your Spend pot");
//   (b) a 92.3211429 USDC pot with a N5,000 bill reads "88.89 USDC" in the hero and "88.88 USDC" in the table's own
//       closing Safe to spend row: the same figure twice, one cent apart, on one screen.
// Both rows hold the amounts in the USDC half of the `Amt` (CSS shows it when the person chose USDC).
//
// Promise: docs/decisions.md row "Adversary d6" (3), "Safe to spend in USDC was the kept kobo converted back ... it is
// now the pot's units less what is held back, converted (safeUnitsOf), on Spending and Home"; task spec goal 1 (a USDC
// conversion on screen is wrong). A fix shows the pot's own units in the Spend pot row and safeUnitsOf in the closing
// row (or any figure that agrees with the hero and the pot), and passes this test.
//
// Real: SpendingTab (run as a function through the d1 harness; the `Both` pieces are called as functions), lib/money.
// Faked: React's useState (slot list).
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
const RATE = "1455.12";
const rent: Bill = { id: "b1", name: "Rent", kobo: BigInt(500_000), every: "month", due: "2026-12-01" };

/** The Spending tab for a pot of `spend` units, with `bills`, as the page builds it. */
function tab(spend: bigint, bills: Bill[]) {
  const plans: Plans = { ...EMPTY_PLANS, bills };
  const safe = safeToSpend({ spendUnits: spend, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills, subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY });
  return mount(SpendingTab, { today: TODAY, rate: { rate: RATE, day: TODAY }, plans, spendUnits: spend, safe, taxSeen: null, onBill: () => {}, onSub: () => {} })();
}

/** A row of the table whose words include `word`. */
const row = (tree: unknown, word: string): El => {
  const section = find(tree, (e) => e.type === "section" && e.props["aria-labelledby"] === "ca-h")!;
  return all(section).find((e) => e.props.role === "row" && text(e).includes(word))!;
};

/** The USDC text of the row's amount (`Both` is a small function component: call it and read the `usdc` half). */
function usdcOf(r: El): string {
  const both = find(r, (e) => typeof e.type === "function" && (e.type as { name: string }).name === "Both")!;
  const amt = (both.type as (p: unknown) => El)(both.props);
  return text(amt.props.usdc);
}

describe("adversary d7: the worked-out table agrees with the hero in USDC", () => {
  it("control: a 100 USDC pot at N1,455.12 shows 100.00 USDC in the Spend pot row", () => {
    expect(usdcOf(row(tab(BigInt(1_000_000_000), []), "Spend pot"))).toBe("100.00 USDC");
  });

  it("the Spend pot row's USDC value is the pot its own left side names (10.05 USDC, not 10.04)", () => {
    const tree = tab(BigInt(100_450_000), [rent]);
    const r = row(tree, "Spend pot");
    expect(text(r)).toContain("10.05 USDC at"); // the row's own words: the pot
    expect(usdcOf(r)).toBe("10.05 USDC");
  });

  it("the closing Safe to spend row shows the same USDC as the hero (88.89, not 88.88)", () => {
    const tree = tab(BigInt(923_211_429), [rent]);
    const hero = find(tree, (e) => "ngn" in e.props && "usdc" in e.props && !("swap" in e.props))!;
    const closing = row(tree, "Safe to spend");
    expect(text(hero.props.usdc)).toContain("88.89");
    expect(usdcOf(closing)).toBe("88.89 USDC");
  });
});

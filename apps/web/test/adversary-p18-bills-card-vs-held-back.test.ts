// Adversary p18: with Show amounts in USDC, Money > Spending says two different figures for one bill's monthly share.
// p12 made the hero's "held back for bills and subscriptions" the receipt's Bills row (which moves a cent so the table adds
// up). The Bills card, on the same tab, still converts the bill on its own: "3.33 a month". One bill of N5,000 a month at
// CBN 1500.00 is 3.3333333 USDC; with 10.006 USDC in Spend the hero and the receipt's Bills row say 3.34 and the Bills card
// says 3.33, and the page does not say any figure is rounded on its own (the receipt foots, so no note is drawn).
// At 651a990 the hero and the card both said 3.33.
//
// Promise: the 2026-12-01 rows (p11, p12) in docs/decisions.md and the port's promise that amounts shown in USDC agree
// with the lines beside them, or the page says they are rounded on their own. A fix makes the card show the same cent as the
// hero, or says the cent is moved, and passes this test.
//
// Real: SpendingTab (run as a function through the d1 harness; `Both` and `Amt` read as elements), lib/money. Faked: useState.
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

const named = (e: El, n: string) => typeof e.type === "function" && (e.type as { name: string }).name === n;
const usdcOf = (both: El): string => text((both.type as (p: unknown) => El)(both.props).props.usdc);
const num = (s: string) => /\d[\d,]*\.\d\d/.exec(s)![0];

describe("adversary p18: Spending in USDC, the Bills card against the hero", () => {
  it("the Bills card's monthly figure is the hero's held-back figure, or the page says a cent was moved", () => {
    const t = tab();
    const stat = find(t, (e) => typeof e.props.className === "string" && e.props.className.includes("iv-stat"))!;
    const hero = num(usdcOf(all(stat).find((e) => named(e, "Both"))!));
    const card = find(t, (e) => named(e, "StackCard") && e.props.id === "bills")!;
    const cardUsdc = num(text(all(card.props.amt).find((e) => named(e, "Amt"))!.props.usdc));
    const notes = all(t)
      .filter((e) => e.type === "p" && typeof e.props.className === "string" && e.props.className.includes("mo-note"))
      .map((e) => text(e))
      .join(" ");
    const disclosed = /rounded to the cent on its own/.test(notes);
    // The Bills row of the receipt is the hero's figure (p12), so the card is the odd one out.
    expect({ hero, card: cardUsdc, agree: cardUsdc === hero || disclosed }).toEqual({ hero, card: cardUsdc, agree: true });
  });
});

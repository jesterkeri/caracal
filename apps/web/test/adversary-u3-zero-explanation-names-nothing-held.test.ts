// Adversary u3 (9a0b7cc): Money's Spending tab explains a zero Safe to spend by naming what is held back. A Spend pot of a
// few stroops (smaller than half a kobo, so spendKobo is 0, yet the pot is not "empty" because spendUnits is not 0n) with
// no bills, subscriptions, goals or tax row has nothing held back at all, yet the hero says "Nothing is safe to spend
// because what is held back use up your Spend pot." (spending-tab.tsx whyZero, the `used.length > 0 ? ... : "what is held back"` fallback).
//
// Spec: "6. When Safe to spend is zero, Money's Spending tab says why, naming only what is actually held back".
// Real: SpendingTab and safeToSpend, the d1 harness as test/ux-safe-zero.test.ts. Control: a bill larger than the pot names bills.
import { describe, expect, it, vi } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { safeToSpend } from "../src/lib/money/math";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const RATE = "1500.00";
const today = "2026-12-01";
const bill = { id: "b", name: "Rent", kobo: BigInt(150_000_000), every: "month" as const, due: "2026-12-20" };

function page(spendUnits: bigint, bills: (typeof bill)[]) {
  const safe = safeToSpend({ spendUnits, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills, subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today })!;
  return { safe, html: text(mount(SpendingTab, { today, rate: { rate: RATE, day: today }, plans: { ...EMPTY_PLANS, bills }, spendUnits, safe, taxSeen: null, onBill: () => {}, onSub: () => {} })()) };
}

describe("the zero explanation names only what is held back", () => {
  it("control: a bill larger than the pot is named", () => {
    const { safe, html } = page(BigInt(10_000_000), [bill]);
    expect(safe.safeKobo).toBe(BigInt(0));
    expect(html).toContain("Nothing is safe to spend because bills use up your Spend pot.");
  });
  it("a pot of 30 stroops with nothing held back is not said to be used up by what is held back", () => {
    const { safe, html } = page(BigInt(30), []);
    // Nothing is held back, and Safe to spend is zero only because the pot is under half a kobo.
    expect(safe.heldKobo).toBe(BigInt(0));
    expect(safe.safeKobo).toBe(BigInt(0));
    expect(html).not.toContain("because what is held back");
  });
});

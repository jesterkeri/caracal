// Safe to spend at zero says what brought it there, and the receipt footnote speaks only of rows that are shown.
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

function page(spendUnits: bigint, taxEstimateKobo: bigint | null, taxPotUnits = BigInt(0)) {
  const bills = [bill];
  const safe = safeToSpend({ spendUnits, goalPotUnits: BigInt(0), taxPotUnits, goalThisMonthUnits: BigInt(0), goals: [], bills, subs: [], taxEstimateKobo: taxEstimateKobo ?? BigInt(0), rate: RATE, today });
  const taxSeen = taxEstimateKobo === null ? null : { totalKobo: taxEstimateKobo, asOf: "2026-11-30T10:00:00Z", taxYear: 2026 };
  return text(mount(SpendingTab, { today, rate: { rate: RATE, day: today }, plans: { ...EMPTY_PLANS, bills }, spendUnits, safe, taxSeen, onBill: () => {}, onSub: () => {} })());
}

describe("Safe to spend at zero", () => {
  it("names what used up the Spend pot", () => {
    expect(page(BigInt(10_000_000), BigInt(0))).toContain("Nothing is safe to spend because bills use up your Spend pot.");
  });
  it("says nothing of the sort when there is money to spend", () => {
    expect(page(BigInt(20_000_000_000), BigInt(0))).not.toContain("Nothing is safe to spend");
  });
});

describe("the footnote matches the rows", () => {
  it("does not say tax is held back when its row is not shown", () => {
    const t = page(BigInt(20_000_000_000), BigInt(1_000), BigInt(20_000_000_000));
    expect(t).not.toContain("Tax is your Tax page estimate");
    expect(t).toContain("nothing is held back for tax");
  });
  it("with no estimate says nothing is held back for tax", () => {
    const t = page(BigInt(20_000_000_000), null);
    expect(t).not.toContain("holds back what the Tax pot does not cover");
    expect(t).toContain("nothing is held back for tax");
  });
});

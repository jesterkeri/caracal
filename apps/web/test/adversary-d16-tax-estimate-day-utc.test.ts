// Adversary d16 (1): the Spending tab (and Home's "How it adds up") names the day of the Tax page's estimate from the
// UTC date of its timestamp, while every other day in the Money pages is a Lagos calendar day.
//
// The Tax page keeps the estimate's `asOf`, a UTC ISO time ("2026-11-30T23:30:00Z", lib/tax/pipeline.ts). Lagos is one
// hour ahead of UTC, so an estimate made at 00:30 on 1 Dec in Lagos has asOf 23:30Z on 30 Nov. use-money.ts already
// reads it as a Lagos day (`thisYears`: lagosToday(new Date(asOf))), so this very estimate counts as the Lagos day 1 Dec
// (and, made at 00:30 on 1 Jan, as 2027's), but spending-tab.tsx prints `shortDay(asOf.slice(0, 10))`, the UTC day:
// "Tax is your Tax page estimate of 30 Nov" for an estimate made on 1 Dec, and "of 31 Dec" for one made on 1 Jan that
// the page just accepted as this year's.
//
// Promise: lib/money/derive.ts header "Months and days are Lagos calendar ones, as the tax estimate uses", and the
// standing rule that a page never states something false.
//
// Real: SpendingTab (run as a function through the d1 harness), lib/money/derive lagosToday, lib/money/plans.
// Faked: React's useState.
import { describe, expect, it, vi } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { lagosToday } from "../src/lib/money/derive";
import { safeToSpend } from "../src/lib/money/math";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const RATE = "1500.00";

function note(today: string, asOf: string): string {
  const spendUnits = BigInt(20_000_000_000);
  const safe = safeToSpend({ spendUnits, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [], subs: [], taxEstimateKobo: BigInt(100_000_000), rate: RATE, today });
  const tab = mount(SpendingTab, { today, rate: { rate: RATE, day: today }, plans: EMPTY_PLANS, spendUnits, safe, taxSeen: { totalKobo: BigInt(100_000_000), asOf, taxYear: 2026 }, onBill: () => {}, onSub: () => {} })();
  const m = /Tax is your Tax page estimate of ([^,]+),/.exec(text(tab));
  if (!m) throw new Error("the tax estimate note is not on the page");
  return m[1]!;
}

describe("adversary d16: the estimate's day is a Lagos day", () => {
  it("control: an estimate made at 10:00Z (11:00 in Lagos) on 30 Nov is 30 Nov in both readings", () => {
    expect(lagosToday(new Date("2026-11-30T10:00:00Z"))).toBe("2026-11-30");
    expect(note("2026-11-30", "2026-11-30T10:00:00Z")).toBe("30 Nov");
  });

  it("an estimate made at 00:30 on 1 Dec in Lagos (23:30Z on 30 Nov) is named 1 Dec, as Lagos days are everywhere else", () => {
    const asOf = "2026-11-30T23:30:00Z";
    expect(lagosToday(new Date(asOf))).toBe("2026-12-01"); // the Lagos day, which use-money's thisYears already uses
    expect(note("2026-12-01", asOf)).toBe("1 Dec");
  });

  it("an estimate made at 00:30 on 1 Jan in Lagos, accepted as this year's, is not named 31 Dec", () => {
    const asOf = "2026-12-31T23:30:00Z";
    expect(lagosToday(new Date(asOf)).slice(0, 4)).toBe("2027"); // thisYears keeps it for 2027
    expect(note("2027-01-01", asOf)).toBe("1 Jan");
  });
});

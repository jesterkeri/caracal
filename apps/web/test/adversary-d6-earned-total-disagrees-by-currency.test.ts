// Adversary d6 (2): "Earned in 2026" is two different sums depending on the display currency. The USDC figure adds
// only the months up to this one (derive.ts yearMonths, `Number(today.slice(5, 7))` months), but the naira figure is
// yearKobo, which adds every payment dated in the year (`p.date.startsWith(year)`). When a payment's Lagos day is in a
// later month than the device's Lagos today (a device clock a little behind the network's, most easily at a month end),
// the hero says 0.00 USDC and N150,000.00 for the same money, and the "so far" line and the chart leave it out too.
// Home's "so far in 2026" counts it, so Home and Money disagree as well.
//
// Promise: task spec goal 1, "earnings totals ... on screen are wrong"; derive.ts yearKobo header "Naira for the year,
// each payment at its CBN rate" against yearMonths "Every month of `today`'s year up to this month": the two must be
// the same payments. Switching Show amounts in (Profile) must not change which money was earned.
//
// Real: EarningsTab (run as a function through the d1 harness), lib/money/derive, lib/money/math. Faked: React's
// useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const FROM = "GCLIENTD6YEARTOTALAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-30" };
const payment = (date: string): EarningPayment => ({
  id: "e1",
  txHash: "b".repeat(64),
  date,
  occurredAt: `${date}T00:00:30Z`,
  amount: "100.0000000",
  goal: "10.0000000",
  tax: "10.0000000",
  from: FROM,
  invoiceRef: "INV-1",
  rate: RATE,
});

/** The hero's two figures for one payment, on a device whose Lagos day is `today`: [naira text, USDC text]. */
function hero(date: string, today: string): [string, string] {
  const pays = paysOf([payment(date)]);
  const tree = mount(EarningsTab, {
    today,
    rate: RATE,
    pays,
    payers: payersOf(pays, {}, today),
    plans: EMPTY_PLANS,
    spendUnits: BigInt(10_000_000_000),
    goalUnits: BigInt(0),
    complete: true,
    coverageFrom: "2026-01-01T00:00:00Z",
    onPayment: () => {},
    onSource: () => {},
    onWatch: () => {},
    okd: () => undefined,
  })();
  // The first two-currency figure on the tab is the hero's "Earned in 2026".
  const amt = find(tree, (e) => "ngn" in e.props && "usdc" in e.props)!;
  return [text(amt.props.ngn), text(amt.props.usdc)];
}

describe("adversary d6: Earned in the year is the same money in naira and in USDC", () => {
  it("control: a payment on the 10th of this month is N150,000.00 and 100.0000000 USDC", () => {
    const [ngn, usdc] = hero("2026-11-10", "2026-11-29");
    expect(ngn).toContain("150,000.00");
    expect(usdc).toContain("100.00");
  });

  it("a payment dated the next month (device clock a little behind) is in both figures or in neither", () => {
    const [ngn, usdc] = hero("2026-12-01", "2026-11-30");
    const inNaira = ngn.includes("150,000.00");
    const inUsdc = usdc.includes("100.00");
    expect(inNaira).toBe(inUsdc);
  });
});

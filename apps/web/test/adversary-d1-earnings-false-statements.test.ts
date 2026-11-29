// Adversary d1 (4): the Earnings tab states two things that are false.
//  (a) "If income stopped" says the money lasts "About 0.0 months of bills", and that regular income "covers 0% of your
//      bills", for a person who has added no bills or subscriptions.
//  (b) The month card is headed "November, same as last month" when last month had nothing and this month has money
//      (a first payment): `pct` is 0 whenever the previous month is 0, and 0 is worded as "same as last month".
//
// (a) Promise: app/money/page.tsx header, "nothing on the page is guessed"; the design's runway card is "how long the
// money lasts if it stopped" (earnings-tab.tsx header). With nothing to pay, the pots do not last 0.0 months and
// income does not cover 0% of nothing: the figure is undefined, and the page states a false outcome. The cause is
// `need && potsK !== null && need > ZERO ? ... : 0` (a need of 0n is falsy) in app/money/earnings-tab.tsx.
//
// Real: EarningsTab (run as a function through the test harness), lib/money. Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import type { Bill } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const FROM = "GCLIENTD1RUNWAYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-29" };
const payment: EarningPayment = {
  id: "e1",
  txHash: "a".repeat(64),
  date: "2026-11-10",
  occurredAt: "2026-11-10T09:00:00Z",
  amount: "100.0000000",
  goal: "10.0000000",
  tax: "10.0000000",
  from: FROM,
  invoiceRef: "INV-1",
  rate: RATE,
};

/** The Earnings tab's words for a person with a 1,000 USDC Spend pot, one regular client and these plans. */
function words(plans: Plans, list: EarningPayment[] = [payment]): string {
  const pays = paysOf(list);
  const sources = { [FROM]: { kind: "regular" as const } };
  const today = "2026-11-29";
  const render = mount(EarningsTab, {
    today,
    rate: RATE,
    pays,
    payers: payersOf(pays, sources, today),
    plans,
    spendUnits: BigInt(10_000_000_000),
    goalUnits: BigInt(0),
    complete: true,
    coverageFrom: "2026-01-01T00:00:00Z",
    onPayment: () => {},
    onSource: () => {},
    onWatch: () => {},
    okd: () => undefined,
  });
  return text(render());
}

const rent: Bill = { id: "b1", name: "Rent", kobo: BigInt(10_000_000), every: "month", due: "2026-12-01" }; // N100,000 a month

describe("adversary d1: the runway does not state a length of time for nothing to pay", () => {
  it("control: with N100,000 of bills a month, 1,000 USDC at N1,500 (N1,500,000) lasts 15.0 months", () => {
    expect(words({ ...EMPTY_PLANS, bills: [rent] })).toContain("About 15.0 months of bills");
  });

  it("with no bills or subscriptions, it does not say the money lasts 0.0 months", () => {
    expect(words(EMPTY_PLANS)).not.toContain("About 0.0 months of bills");
  });

  it("with no bills or subscriptions, it does not say income covers 0% of them", () => {
    expect(words(EMPTY_PLANS)).not.toMatch(/covers 0% of your bills/);
  });
});

describe("adversary d1: the month card does not call a first payment 'same as last month'", () => {
  it("control: 100 USDC in October and 100 USDC in November is the same as last month", () => {
    const oct: EarningPayment = { ...payment, id: "e0", date: "2026-10-10", occurredAt: "2026-10-10T09:00:00Z" };
    expect(words(EMPTY_PLANS, [payment, oct])).toContain("November, same as last month");
  });

  it("nothing in October and 100 USDC in November is not 'same as last month'", () => {
    expect(words(EMPTY_PLANS, [payment])).not.toContain("November, same as last month"); // the amount beside it is +100.00 USDC vs Oct
  });
});

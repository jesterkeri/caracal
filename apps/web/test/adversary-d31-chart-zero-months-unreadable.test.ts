// Adversary d31 (1): the Earnings "By month" chart states 0.00 USDC for every month Caracal could not read.
//
// The payments list holds only what the RPC still keeps (about 7 days) unless the contract's creation is in the window
// (`complete`). With a history that is not whole, the readable window starts at `coverage.from`; every month wholly before
// it is unknown, not empty. d12, d13 and d20 made the headline, the month card, the average month and Home's month
// and year lines name what they can read ("since 24 Nov"), but the chart still draws one bar for every month of the
// year and says so in words: the bar's tooltip "Jan: 0.00 USDC" and the chart's accessible description "USDC received
// per month in 2026: Jan 0.00, Feb 0.00, ... Nov 250.00". A person (or a screen reader) is told that January to October
// received nothing, from a list that could not see them.
//
// Promises: standing product rule "a page never claims what it does not know"; docs/decisions.md d12 "pages spoke as if
// that were the whole history", d13 (2) "named only when read whole", d20 (2) "a year it cannot see is not 'nothing'".
//
// Real: EarningsTab (run as a function through the d1 harness), lib/money/derive. Faked: React's useState.
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { all, mount } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-30";
const FROM = "GPAYERD31CHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const payment = (date: string): EarningPayment => ({
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date,
  occurredAt: `${date}T10:00:00Z`,
  amount: "250.0000000",
  goal: "25.0000000",
  tax: "25.0000000",
  from: FROM,
  invoiceRef: "INV-1",
  rate: { rate: "1500.00", day: date },
});

/** The chart's accessible description and every bar's tooltip, for a history read from `coverageFrom` on. */
function chart(complete: boolean, coverageFrom: string) {
  const pays = paysOf([payment("2026-11-25")]);
  const tree = mount(EarningsTab, {
    today: TODAY,
    rate: { rate: "1500.00", day: TODAY },
    pays,
    payers: payersOf(pays, {}, TODAY),
    plans: EMPTY_PLANS,
    spendUnits: BigInt(2_000_000_000),
    goalUnits: BigInt(250_000_000),
    complete,
    coverageFrom,
    onPayment: () => {},
    onSource: () => {},
    onWatch: () => {},
    okd: () => undefined,
  })();
  const bars = all(tree).find((e) => e.type === "div" && e.props.className === "bars grow")!;
  const titles = all(bars)
    .map((e) => e.props["data-tip"])
    .filter((t): t is string => typeof t === "string");
  return { label: String(bars.props["aria-label"]), titles };
}

describe("adversary d31: the Earnings chart does not say a month it could not read received nothing", () => {
  it("control: with the whole history read, January to October are honestly 0.00", () => {
    const c = chart(true, "2026-01-01T00:00:00Z");
    expect(c.label).toContain("Jan 0.00");
    expect(c.label).toContain("Nov 250.00");
  });

  it("control: the payment of 25 Nov is in the chart", () => {
    const c = chart(false, "2026-11-23T09:00:00Z");
    expect(c.label).toContain("Nov 250.00");
  });

  it("history readable only from 23 Nov: the chart's description does not state 0.00 for months before it", () => {
    const c = chart(false, "2026-11-23T09:00:00Z");
    // January to October lie wholly before the first readable instant.
    expect(c.label).not.toMatch(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct) 0\.00/);
  });

  it("history readable only from 23 Nov: no bar's tooltip says a month it could not read had 0.00 USDC", () => {
    const c = chart(false, "2026-11-23T09:00:00Z");
    expect(c.titles.filter((t) => /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct): 0\.00 USDC/.test(t))).toEqual([]);
  });
});

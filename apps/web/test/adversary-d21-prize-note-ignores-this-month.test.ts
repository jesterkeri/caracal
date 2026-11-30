// Adversary d21 (1): the Earnings month card says "No prize or bounty in either month." when a prize arrived this month.
//
// Promise: standing product rule "a page never claims what it does not know" (a page must not state something false).
// app/money/earnings-tab.tsx builds the note under "<Month>, <change>" from only last month's payers:
// `x.payers.some((p) => p.kind === "prize" && (p.byMonth.get(prevK) ?? ZERO) > ZERO) ? "" : "No prize or bounty in either month. "`.
// A prize paid this month and none last month passes that test as "no prize", so the card says there is none in either
// month while the chart (mo-bar prize) and the Income sources list mark this month as a prize month.
//
// Real: EarningsTab (run as a function through the d1 harness), lib/money/derive. Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-30";
const FROM = "GPAYERD21PRIZENOTEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const payment = (date: string): EarningPayment => ({
  id: `${date}-0000000001`,
  txHash: "b".repeat(64),
  date,
  occurredAt: `${date}T10:00:00Z`,
  amount: "100.0000000",
  goal: "20.0000000",
  tax: "10.0000000",
  from: FROM,
  invoiceRef: "INV-21",
  rate: { rate: "1500.00", day: date },
});

/** The Earnings tab's words for one payer paid on `dates`, labelled `kind`. */
function words(dates: string[], kind: "prize" | "project") {
  const pays = paysOf(dates.map(payment));
  const sources = { [FROM]: { kind } };
  return text(
    mount(EarningsTab, {
      today: TODAY,
      rate: { rate: "1500.00", day: TODAY },
      pays,
      payers: payersOf(pays, sources, TODAY),
      plans: { ...EMPTY_PLANS, sources },
      spendUnits: BigInt(700_000_000),
      goalUnits: BigInt(200_000_000),
      complete: true,
      coverageFrom: "2026-01-01T00:00:00Z",
      onPayment: () => {},
      onSource: () => {},
      onWatch: () => {},
      okd: () => undefined,
    })(),
  );
}

const NONE = "No prize or bounty in either month.";

describe("adversary d21: the month card's prize note", () => {
  it("control: a one-off project in both months is no prize, and the card says so", () => {
    expect(words(["2026-10-20", "2026-11-20"], "project")).toContain(NONE);
  });

  it("control: a prize last month means the card does not say there was none in either month", () => {
    expect(words(["2026-10-20"], "prize")).not.toContain(NONE);
  });

  it("a prize paid this month (none last month) is not called 'no prize or bounty in either month'", () => {
    // The payer is labelled a prize and paid on 20 Nov: this month has a prize, so "in either month" is false.
    expect(words(["2026-11-20"], "prize")).not.toContain(NONE);
  });
});

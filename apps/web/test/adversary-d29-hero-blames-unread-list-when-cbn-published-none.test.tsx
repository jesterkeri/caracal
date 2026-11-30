// Adversary d29 (1): the Earnings hero says CBN's rate list "could not be read" for payments that have no naira value
// because CBN published no rate within 10 days before them, although the list WAS read.
//
// lib/money/earnings.ts gives every payment `rate: null` in two different cases: the list could not be read (the route
// also sets `rateUnread: true`, adversary d21) and the list was read but holds no single readable rate on or within 10
// days before the payment's day (a stale list, or a run of days CBN published conflicting rates for). The d21 fix made
// the payment sheet tell them apart. The Earnings hero (app/money/earnings-tab.tsx, the line after the `mo-row`) still
// says "N of them could not be valued in naira: the CBN rate list could not be read." for every unvalued payment of
// the year, with no look at `rateUnread`.
//
// Promise: standing product rule "a page never claims what it does not know" and docs/decisions.md 2026-11-30 adversary
// d21 (2) ("the page must say the list could not be read, not that CBN published nothing", the sentence cuts both ways:
// each case gets its own words). A fix words the hero by `rateUnread` and passes this test; the control (a payment
// with `rateUnread`) keeps "could not be read".
//
// Real: EarningsTab (rendered to static markup), lib/money/derive, lib/money/earnings's own rateOnOrBefore. Faked: nothing.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import { rateOnOrBefore, type EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import type { RateTable } from "../src/lib/tax/cbn-rates";

// The workspace package @caracal/tax does not resolve through the worktree's links; earnings.ts imports it through pipeline.ts.
vi.mock("@caracal/tax", () => ({ DISCLAIMER: "", estimate: () => ({}), getRules: () => ({}) }));

const TODAY = "2026-11-30";
const noop = () => {};
const words = (html: string) => html.replace(/<[^>]*>/g, "");

const payment = (rate: EarningPayment["rate"], unread = false): EarningPayment => ({
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date: "2026-11-28",
  occurredAt: "2026-11-28T10:00:00Z",
  amount: "100.0000000",
  goal: "20.0000000",
  tax: "10.0000000",
  from: "GPAYERD29AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-29",
  rate,
  ...(unread ? { rateUnread: true as const } : {}),
});

function hero(p: EarningPayment): string {
  const pays = paysOf([p]);
  const html = renderToStaticMarkup(
    <EarningsTab
      today={TODAY}
      rate={null}
      pays={pays}
      payers={payersOf(pays, {}, TODAY)}
      plans={EMPTY_PLANS}
      spendUnits={BigInt(0)}
      goalUnits={BigInt(0)}
      complete={true}
      coverageFrom="2026-01-01T00:00:00Z"
      onPayment={noop}
      onSource={noop}
      onWatch={noop}
      okd={() => undefined}
    />,
  );
  return words(html);
}

describe("adversary d29: the Earnings hero names why a payment has no naira value", () => {
  it("control: when CBN's list could not be read (rateUnread), the hero says so", () => {
    expect(hero(payment(null, true))).toContain("could not be valued in naira: the CBN rate list could not be read");
  });

  it("the route's own rateOnOrBefore gives rate null for a list that was read, with no rate within 10 days of the payment", () => {
    // A list read in full whose newest row is 17 Nov (CBN has published nothing since): nothing on or within 10 days before 28 Nov.
    const table: RateTable = { byDate: new Map([["2026-11-17", "1387.8883"]]), conflicting: new Set() };
    expect(rateOnOrBefore(table, "2026-11-28")).toBeNull();
  });

  it("a payment whose list WAS read (rate null, no rateUnread) is not blamed on an unreadable list", () => {
    const text = hero(payment(null, false));
    expect(text).toContain("could not be valued in naira");
    expect(text).not.toContain("the CBN rate list could not be read");
  });
});

// Adversary p22 (Money, 463679d): the Earnings "By month" chart marks a month that had a prize or bounty (brown bar, the
// legend "A month with a prize or bounty", and the hover tip "Oct: 25.00 USDC, with a prize or bounty"). After 463679d the
// months are no longer keyboard stops and the chart is one image, role="img", whose label names only each month's amount,
// so a keyboard or screen-reader user cannot learn which month was the prize month: a fact a mouse user reads. Its children
// are presentational inside role="img", so the tip and the bar colour are not exposed either.
//
// Promise: the task's "a figure a mouse user can read is [not] unavailable to a keyboard or screen-reader user" and
// docs/decisions.md 2026-12-01 "Adversary p20 and p21" ("the chart's own label still names every month's amount"; the
// months were dropped as stops on that basis, so what the tip said has to live in the label). A fix is to say the prize
// in the label (or anywhere reachable and tied to the month); both pass.
//
// Real: EarningsTab rendered to static markup, lib/money. Faked: nothing.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";

const TODAY = "2026-11-30";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const noop = () => {};
const FROM = "GPAYERP22PRIZEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const pay = (date: string, amount: string): EarningPayment => ({
  id: `0000000000000000001-${date}`,
  txHash: "a".repeat(64),
  date,
  occurredAt: `${date}T10:00:00Z`,
  amount,
  goal: "0.0000000",
  tax: "0.0000000",
  from: FROM,
  invoiceRef: "INV-1",
  rate: { rate: "1500.00", day: date },
});

// One payment in October from a payer marked as a prize or bounty source.
const plans: Plans = { ...EMPTY_PLANS, sources: { [FROM]: { kind: "prize" } } };
const pays = paysOf([pay("2026-10-12", "25.0000000")]);
const html = renderToStaticMarkup(
  <EarningsTab today={TODAY} rate={{ rate: "1500.00", day: TODAY }} pays={pays} payers={payersOf(pays, plans.sources, TODAY)} plans={plans} spendUnits={U(200)} goalUnits={U(20)} complete coverageFrom="2026-01-01T00:00:00Z" onPayment={noop} onSource={noop} onWatch={noop} okd={() => undefined} />,
);
const label = /role="img" aria-label="([^"]*)"/.exec(html)?.[1] ?? "";

describe("adversary p22: the Earnings chart's label tells which month had a prize", () => {
  it("control: October is a prize month on the page (legend and prize bar) and the label names its amount", () => {
    expect(html).toContain("A month with a prize or bounty");
    expect(label).toContain("Oct 25.00");
  });

  it("the chart's label says October was the prize month, as its hover tip does", () => {
    expect(label).toMatch(/Oct 25\.00[^,]*prize/i);
  });
});

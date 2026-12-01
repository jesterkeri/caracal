// Adversary p20 (Money, c3a10e1): the Earnings "By month" chart makes every past month a keyboard tab stop (tabIndex 0 on
// .bar-col) whose only text is the CSS tooltip (data-tip, drawn by ::after content). The element has no role and no
// aria-label, so in the accessibility tree each is a focusable, nameless generic. A person tabbing through the page lands
// on ten silent stops before the cards.
//
// Promise: "every control a person can see is reachable by keyboard and named for assistive technology" (docs/decisions.md,
// 2026-12-01 Money rows; Codex design 1:1 R1 #1 is the same promise for closed cards). A fix is either a name on each stop
// (aria-label, aria-labelledby or title) or no stop (no tabIndex); both pass.
//
// Checked in Chromium (headless shell 1243, this markup with the Money stylesheets, CDP Accessibility.getFullAXTree): ten
// focusable "generic" nodes with an empty name, attributes class="bar-col past-col" tabindex="0" data-tip="Jan: 0.00 USDC".
//
// Real: EarningsTab rendered to static markup, lib/money. Faked: nothing.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const TODAY = "2026-11-30";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const noop = () => {};
const FROM = "GPAYERP20CHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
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

const pays = paysOf([pay("2026-11-25", "250.0000000"), pay("2026-10-12", "25.0000000")]);
const html = renderToStaticMarkup(
  <EarningsTab today={TODAY} rate={{ rate: "1500.00", day: TODAY }} pays={pays} payers={payersOf(pays, {}, TODAY)} plans={EMPTY_PLANS} spendUnits={U(200)} goalUnits={U(20)} complete coverageFrom="2026-01-01T00:00:00Z" onPayment={noop} onSource={noop} onWatch={noop} okd={() => undefined} />,
);

/** Every opening tag that is a keyboard tab stop (tabindex="0") on an element that takes its name from nothing by itself (not a button, link or field). */
const tabStops = (h: string) => [...h.matchAll(/<(?!\/|button|a[ >]|input|select|textarea)[^>]*\btabindex="0"[^>]*>/g)].map((m) => m[0]);

describe("adversary p20: a tab stop in the Earnings chart is named", () => {
  it("control: the chart is drawn and its months are read out by the chart's own label", () => {
    expect(html).toContain('role="img"');
    expect(html).toContain("Oct 25.00");
  });

  it("every tab stop in the markup (a past month's bar) carries a name, or there are no such stops", () => {
    const stops = tabStops(html);
    const nameless = stops.filter((t) => !/\baria-label="[^"]+"|\baria-labelledby="[^"]+"|\btitle="[^"]+"/.test(t));
    expect(nameless).toEqual([]);
  });
});

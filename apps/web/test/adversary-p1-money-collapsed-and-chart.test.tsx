// Adversary p1 (Money page port, 7e1fcb4 against 651a990): things the 1:1 design port changed that its decisions row
// ("display only ... every state that existed still shows what it showed") does not cover.
//
// (1) "Your split" on the Savings tab was `{open && <div ...>}`: closed, its sliders, Reset and Save split did not exist.
//     The port always renders the body and hides it with CSS only (grid-template-rows: 0fr, overflow: hidden, no
//     visibility), so while the section is collapsed a keyboard user still tabs onto two invisible sliders and a screen
//     reader still reads them. Likewise the Spending tab's "How it's worked out" lost its `hidden` attribute.
// (2) The Earnings "By month" bar height floor went from 6% to 22%. A month with nothing and a month holding up to 22%
//     of the best month now draw the same bar, so the chart no longer tells them apart (at 651a990: 6% against 10%).
//
// Promise: docs/decisions.md 2026-12-01 "Money ... 1:1 port ... Display only: no word, number, link or money logic
// changed" and the rule that a page shows what it knew, not more or less (a chart bar is a figure shown).
//
// Real: SavingsTab, SpendingTab and EarningsTab rendered to static markup, lib/money. Faked: nothing.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { SavingsTab } from "../src/app/money/savings-tab";
import { SpendingTab } from "../src/app/money/spending-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { safeToSpend } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";

const TODAY = "2026-11-30";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const noop = () => {};
const FROM = "GPAYERP1CHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** Whether the markup before `marker` (within `html`) holds an inert or hidden attribute. */
const hiddenBefore = (html: string, marker: string) => /\binert(=""|\b)|\shidden=""/.test(html.slice(0, html.indexOf(marker)));

describe("adversary p1: a collapsed section does not leave its controls reachable", () => {
  const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: U(1500), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
  const html = renderToStaticMarkup(<SavingsTab today={TODAY} rate="1500.00" plans={plans} goalPotUnits={U(50)} goalThisMonthUnits={BigInt(0)} monthReadFrom={null} taxBps={1000} goalBps={2000} pays={[]} onGoal={noop} onMove={noop} onPickGoal={noop} />);

  it("control: Your split is closed on first render", () => {
    expect(html).toMatch(/aria-expanded="false"[^>]*aria-controls="split-body"/);
  });

  it("Your split, closed: the Tax and Goal sliders are not left in the tab order and accessibility tree", () => {
    const split = html.slice(html.indexOf('id="split-body"'));
    // Either not rendered at all (651a990), or wrapped so it is inert or hidden. CSS clipping alone is not enough.
    const sliderIsReachable = split.includes('type="range"') && !hiddenBefore(split, 'type="range"');
    expect(sliderIsReachable).toBe(false);
  });
});

describe("adversary p1: the Spending receipt, folded, is hidden from screen readers", () => {
  const safe = safeToSpend({ spendUnits: U(1000), goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: "1500.00", today: TODAY });
  const html = renderToStaticMarkup(<SpendingTab today={TODAY} rate={{ rate: "1500.00", day: TODAY }} plans={EMPTY_PLANS} spendUnits={U(1000)} safe={safe} taxSeen={null} taxWait={null} onBill={noop} onSub={noop} />);

  it("control: the fold is closed on first render", () => {
    expect(html).toMatch(/aria-expanded="false"[^>]*aria-controls="ca-body"/);
  });

  it("the receipt's body is hidden or inert while folded (651a990: the hidden attribute)", () => {
    const tag = /<div[^>]*id="ca-body"[^>]*>/.exec(html)![0];
    expect(/\binert\b|\shidden=""/.test(tag)).toBe(true);
  });
});

describe("adversary p1: the Earnings chart still tells a month of nothing from a small month", () => {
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
  /** Bar height (the --h percent) of the bar whose tooltip starts with `tip`. */
  const height = (tip: string) => {
    const m = new RegExp(`style="--h:([0-9.]+)%[^"]*"[^>]*(?:data-tip|title)="${tip}`).exec(html);
    if (!m) throw new Error(`no bar with tip ${tip}`);
    return Number(m[1]);
  };

  it("control: October is 25.00 USDC, January 0.00", () => {
    expect(html).toContain("Oct: 25.00 USDC");
    expect(html).toContain("Jan: 0.00 USDC");
  });

  it("a month of 25.00 USDC (10% of the best) draws a taller bar than a month of 0.00 USDC", () => {
    expect(height("Oct: 25.00")).toBeGreaterThan(height("Jan: 0.00"));
  });
});

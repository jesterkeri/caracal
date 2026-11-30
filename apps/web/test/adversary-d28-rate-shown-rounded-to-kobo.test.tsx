// Adversary d28: the naira-per-dollar rate the Money page names is not the CBN rate it converted with.
//
// CBN publishes its official rate with four decimals (the recorded NFEM rows in apps/web/test, for example
// "1387.8883" and "1392.2481", are real ones). lib/money/math.ts converts with the rate "as CBN wrote it" (up to 6
// decimals), but the pages name the rate through `unitsToKobo(1 USDC, rate)`, which rounds it to the kobo: "₦1,387.89
// per USD, CBN official rate". Beside it the same page shows the conversion made with the full rate, so the figures do
// not reconcile: 1,000.00 USDC "at ₦1,387.89" is shown as ₦1,387,888.30 (1,000 times the named rate is ₦1,387,890.00).
// The rate named as "CBN official" is a figure CBN never published.
//
// Promise: lib/money/math.ts header ("a CBN rate given as CBN wrote it ... Each conversion rounds half up to the kobo,
// once"); standing product rule "a page never claims what it does not know" and "money math exact"; docs/decisions.md
// 2026-11-29 (every payment valued "at the latest CBN rate published on or before its day ... the rate's own day shown").
//
// Real: SpendingTab and MoneySheets (rendered to static markup), lib/money. Faked: nothing.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { SpendingTab } from "../src/app/money/spending-tab";
import { paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { safeToSpend } from "../src/lib/money/math";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const USDC = (n: number) => BigInt(n) * BigInt(10_000_000);
const TODAY = "2026-11-30";
const noop = () => {};
/** The page's words: markup removed, nothing added between the pieces. */
const words = (html: string) => html.replace(/<[^>]*>/g, "");
/** A grouped decimal ("1,387.8883") as an integer scaled by 10^dp. */
function scaledBy(s: string, dp: number): bigint {
  const [whole, frac = ""] = s.replace(/,/g, "").split(".");
  return BigInt(whole! + frac.padEnd(dp, "0").slice(0, dp));
}

type Row = { usdc: string; rate: string; naira: string };

/** The Spending tab's "How it's worked out" Spend pot row: the USDC shown, the rate named per USD, the naira shown. */
function spendRow(rate: string, spendUsdc: number): Row {
  const safe = safeToSpend({ spendUnits: USDC(spendUsdc), goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate, today: TODAY });
  const html = renderToStaticMarkup(<SpendingTab today={TODAY} rate={{ rate, day: TODAY }} plans={EMPTY_PLANS} spendUnits={USDC(spendUsdc)} safe={safe} taxSeen={null} taxWait={null} onBill={noop} onSub={noop} />);
  const m = /Spend pot([\d,]+\.\d\d) USDC at N₦([\d,]+\.\d+?)N₦([\d,]+\.\d\d)/.exec(words(html));
  if (!m) throw new Error(`the Spend pot row was not found in: ${words(html).slice(0, 700)}`);
  return { usdc: m[1]!, rate: m[2]!, naira: m[3]! };
}

/** Whether the USDC shown, times the rate named, gives the naira shown, to within half a kobo. */
function reconciles(r: Row): boolean {
  // USDC in cents (x100) times the rate scaled 1e6 is naira x 1e8; the naira shown in kobo (x100) scaled by 1e6 is the same.
  const product = scaledBy(r.usdc, 2) * scaledBy(r.rate, 6);
  const shown = scaledBy(r.naira, 2) * BigInt(1_000_000);
  const diff = product > shown ? product - shown : shown - product;
  return diff <= BigInt(500_000); // half a kobo is 0.005 naira, which is 500,000 in naira x 1e8
}

describe("adversary d28: the rate a page names is the rate it used", () => {
  it("control: a rate CBN wrote to the kobo (1530.25) is named as written, and 1,000 USDC at it reconciles", () => {
    const r = spendRow("1530.25", 1000);
    expect(r.rate).toBe("1,530.25");
    expect(r.naira).toBe("1,530,250.00");
    expect(reconciles(r)).toBe(true);
  });

  it("the Spending tab names a four-decimal CBN rate (1387.8883) so that the figures beside it reconcile", () => {
    const r = spendRow("1387.8883", 1000);
    // The conversion itself is right: 1,000 USDC at 1387.8883 is 1,387,888.30 naira.
    expect(r.naira).toBe("1,387,888.30");
    // The rate named beside it must be one that gives that figure; "1,387.89" gives 1,387,890.00.
    expect(reconciles(r)).toBe(true);
  });

  it("a payment's sheet names the rate it valued the payment at (1387.8883), not a kobo-rounded one", () => {
    const raw: EarningPayment = {
      id: "e1",
      txHash: "ab".repeat(32),
      date: "2026-11-27",
      occurredAt: "2026-11-27T10:00:00Z",
      amount: "1000.0000000",
      goal: "200.0000000",
      tax: "100.0000000",
      from: "GFROMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      invoiceRef: "INV-1",
      rate: { rate: "1387.8883", day: "2026-11-27" },
    };
    const pay = paysOf([raw])[0]!;
    const html = renderToStaticMarkup(
      <MoneySheets open={{ kind: "pay", pay }} onClose={noop} plans={EMPTY_PLANS} wallet="CWALLET" today={TODAY} rate={null} savePlans={() => true} toast={noop} goalPotUnits={BigInt(0)} goalThisMonthUnits={BigInt(0)} safeNow={null} safeAfterMove={() => null} />,
    );
    const m = /N₦([\d,]+\.\d\d) on 27 Nov at N₦([\d,]+\.\d+?) per USD/.exec(words(html));
    if (!m) throw new Error(`the payment line was not found in: ${words(html).slice(0, 700)}`);
    // 1,000 USDC at 1387.8883 is 1,387,888.30 naira.
    expect(m[1]).toBe("1,387,888.30");
    // The rate named for it, times 1,000 USDC, must give that; "1,387.89" gives 1,387,890.00.
    expect(reconciles({ usdc: "1,000.00", rate: m[2]!, naira: m[1]! })).toBe(true);
  });
});

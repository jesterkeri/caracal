// Adversary p5 (Money port, 7f63bde against 651a990): the Earnings "By month" chart still draws what it does not know, and
// still cannot tell small months apart, because app.css floors every .bar at 44px and only a month that was read as 0.00
// carries the design's `zero` class (which lifts that floor).
//
// (1) A month Caracal could not read (history not whole) has --h: 0% and no `zero` class, so it is drawn at the 44px floor,
//     over a quarter of the card. adversary d31 (earnings-tab.tsx: "A month Caracal could not read draws no bar: its payments
//     are unknown, not 0") says it draws no bar. At 651a990 `.mo-bar { min-height: 6px }` drew it lower than a month read as
//     0.00 (6px against 9px of 150px); now it is drawn four times higher than that month.
// (2) Months below 44 / 154 = 29% of the best month are all the same 44px bar. At 651a990 the same months were 9px and
//     36px. A bar's height is a figure shown ("never a figure it did not", docs/decisions.md 2026-12-01 Money row).
// (3) A month read as 0.00 is lifted to `min-height: 0`, so it is drawn at 6% of 154px = 9.2px, but `.bar` has
//     `padding-bottom: 10px` and `overflow: hidden`, so the month's own label (inside the bar) has no room: "Jan" is not drawn
//     for a month of nothing, where 651a990 drew every label below its bar.
//
// Real: EarningsTab to static markup, the real stylesheets read from disk (same method as adversary-p3-chart-bar-css-floor).
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const TODAY = "2026-11-30";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const noop = () => {};
const FROM = "GPAYERP5CHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const css = (f: string) => readFileSync(new URL(`../src/styles/design/${f}`, import.meta.url), "utf8");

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

const render = (payments: EarningPayment[], complete: boolean, coverageFrom: string) => {
  const pays = paysOf(payments);
  return renderToStaticMarkup(
    <EarningsTab today={TODAY} rate={{ rate: "1500.00", day: TODAY }} pays={pays} payers={payersOf(pays, {}, TODAY)} plans={EMPTY_PLANS} spendUnits={U(200)} goalUnits={U(20)} complete={complete} coverageFrom={coverageFrom} onPayment={noop} onSource={noop} onWatch={noop} okd={() => undefined} />,
  );
};

/** The bar of the month whose tooltip starts with `tip`: its --h percent and the classes on the .bar inside its column. */
function bar(html: string, tip: string) {
  const col = new RegExp(`<div class="bar-col[^"]*" style="--h:([0-9.]+)%[^"]*"[^>]*data-tip="${tip}[^"]*"[^>]*><div class="(bar [^"]*)"`).exec(html);
  if (!col) throw new Error(`no bar with tip ${tip}`);
  return { h: Number(col[1]), cls: col[2]!.trim().split(/\s+/) };
}

const app = css("app.css");
const money = css("money.css");
const num = (re: RegExp, src: string) => {
  const v = Number(re.exec(src)?.[1] ?? NaN);
  if (Number.isNaN(v)) throw new Error(`stylesheet rule not found: ${re}`);
  return v;
};
/** The px height the stylesheets give that bar in the Money card (200px card, 46px top padding). */
function drawnPx(b: { h: number; cls: string[] }) {
  const content = num(/\.mo-card \.bars \{[^}]*?height: (\d+)px/, money) - num(/\.mo-card \.bars \{[^}]*?padding: (\d+)px/, money);
  const floor = num(/\n\.bar \{[^}]*?min-height: (\d+)px/, app);
  const zeroFloor = /\.mo-card \.bar\.zero \{ min-height: 0; \}/.test(money) ? 0 : floor;
  return Math.max(b.cls.includes("zero") ? zeroFloor : floor, (b.h / 100) * content);
}

describe("adversary p5: the Earnings chart's drawn heights match what is known", () => {
  // Only the last 7 days are readable: 23 Nov on. January to October are not read; November holds 250 USDC.
  const partial = render([pay("2026-11-25", "250.0000000")], false, "2026-11-23T09:00:00Z");
  // Whole history: January is read and empty.
  const whole = render([pay("2026-11-25", "250.0000000"), pay("2026-10-12", "25.0000000")], true, "2026-01-01T00:00:00Z");

  it("control: January is 'not read' with a partial history, and 0.00 (read) with a whole one", () => {
    expect(partial).toContain("Jan: not read");
    expect(whole).toContain("Jan: 0.00 USDC");
    expect(bar(whole, "Jan: 0.00").cls).toContain("zero");
    expect(bar(partial, "Jan: not read").h).toBe(0);
  });

  it("a month that could not be read is not drawn taller than a month read as 0.00 (651a990: 6px against 9px)", () => {
    expect(drawnPx(bar(partial, "Jan: not read"))).toBeLessThanOrEqual(drawnPx(bar(whole, "Jan: 0.00")));
  });

  it("a month of 2.5 USDC and a month of 62.5 USDC (1% and 25% of the best) are not the same bar (651a990: 9px and 36px)", () => {
    const html = render([pay("2026-11-25", "250.0000000"), pay("2026-10-12", "62.5000000"), pay("2026-09-12", "2.5000000")], true, "2026-01-01T00:00:00Z");
    expect(drawnPx(bar(html, "Oct: 62.50"))).toBeGreaterThan(drawnPx(bar(html, "Sep: 2.50")));
  });

  it("a month read as 0.00 is tall enough to hold its own label (the bar pads 10px at the bottom and clips what overflows)", () => {
    const b = bar(whole, "Jan: 0.00");
    const pad = num(/\n\.bar \{[^}]*?padding-bottom: (\d+)px/, app);
    expect(/\n\.bar \{[^}]*?overflow: hidden/.test(app)).toBe(true);
    // The label's own height is at least its 11px font (.mo-card .bar-lbl); the bar must hold padding plus that.
    expect(drawnPx(b)).toBeGreaterThanOrEqual(pad + 11);
  });
});

// Adversary p3 (Money port, 229cfa6 against 651a990): the Earnings "By month" chart draws a month of nothing at the same
// height as a small month, because the design's stylesheet floors every bar at 44px and the port never marks a zero month.
//
// adversary p1 (3) found the 22% height floor in the component and its fix (decisions row 2026-12-01 "Adversary p1 and p2")
// put the component's floor back to 6%. But a bar's height is not only its --h: app.css gives `.bar { height: var(--h);
// min-height: 44px }`, and the design's own answer for an empty month, `.mo-card .bar.zero { min-height: 0 }` in
// styles/design/money.css, is dead code: earnings-tab.tsx never puts `zero` on a bar. In the 200px card a bar below
// 44 / 154 = 29% of the best month is therefore drawn at 44px, so January (0.00 USDC) and October (25.00 USDC, 10% of
// the best month) are the same bar. At 651a990 they were 6px and about 12px (`.mo-bar { min-height: 6px }`, 150px chart).
//
// Promise: docs/decisions.md 2026-12-01 "Money ... 1:1 port ... Display only: no number ... changed" and "never a figure it
// did not" (a bar's height is a figure shown); p1's own rule: the chart still tells a month of nothing from a small month.
//
// Real: EarningsTab to static markup, the real stylesheets read from disk. The effective height is the bar's --h of the
// card's content height, floored by the min-height the stylesheets give a bar with the classes the component set.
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
const FROM = "GPAYERP3CHARTFLOORAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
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

const pays = paysOf([pay("2026-11-25", "250.0000000"), pay("2026-10-12", "25.0000000")]);
const html = renderToStaticMarkup(
  <EarningsTab today={TODAY} rate={{ rate: "1500.00", day: TODAY }} pays={pays} payers={payersOf(pays, {}, TODAY)} plans={EMPTY_PLANS} spendUnits={U(200)} goalUnits={U(20)} complete coverageFrom="2026-01-01T00:00:00Z" onPayment={noop} onSource={noop} onWatch={noop} okd={() => undefined} />,
);

/** The bar of the month whose tooltip starts with `tip`: its --h percent and the classes on the .bar inside its column. */
function bar(tip: string) {
  const col = new RegExp(`<div class="bar-col[^"]*" style="--h:([0-9.]+)%[^"]*"[^>]*(?:data-tip|title)="${tip}[^"]*"[^>]*><div class="(bar [^"]*)"`).exec(html);
  if (!col) throw new Error(`no bar with tip ${tip}`);
  return { h: Number(col[1]), cls: col[2]!.trim().split(/\s+/) };
}

/** The px height the stylesheets give that bar in the Money card. */
function drawnPx(b: { h: number; cls: string[] }) {
  const app = css("app.css");
  const money = css("money.css");
  const num = (re: RegExp, src: string) => Number(re.exec(src)?.[1] ?? NaN);
  const cardH = num(/\.mo-card \.bars \{[^}]*?height: (\d+)px/, money);
  const padTop = num(/\.mo-card \.bars \{[^}]*?padding: (\d+)px/, money);
  const content = cardH - padTop;
  // `.bar { ... min-height: 44px }` in app.css, lifted to 0 by `.mo-card .bar.zero` only when the bar carries `zero`.
  const floor = num(/\n\.bar \{[^}]*?min-height: (\d+)px/, app);
  const zeroFloor = /\.mo-card \.bar\.zero \{ min-height: 0; \}/.test(money) ? 0 : floor;
  return Math.max(b.cls.includes("zero") ? zeroFloor : floor, (b.h / 100) * content);
}

describe("adversary p3: the Earnings chart still tells a month of nothing from a small month", () => {
  it("control: October is 25.00 USDC (10% of the best month), January 0.00, and the card is 200px with a 44px bar floor", () => {
    expect(html).toContain("Oct: 25.00 USDC");
    expect(html).toContain("Jan: 0.00 USDC");
    expect(bar("Oct: 25.00").h).toBeGreaterThan(bar("Jan: 0.00").h);
    expect(drawnPx({ h: 100, cls: [] })).toBe(154);
  });

  it("a month of 25.00 USDC is drawn taller than a month of 0.00 USDC", () => {
    expect(drawnPx(bar("Oct: 25.00"))).toBeGreaterThan(drawnPx(bar("Jan: 0.00")));
  });
});

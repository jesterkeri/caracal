// Codex review R2 of the 1:1 design port (7b529fe): the Earnings chart's past-month amounts were shown only in a tip that
// appears on mouse hover (app.css .bar-col.past-col:hover::after, inside (hover: hover) and (pointer: fine)); after p20 the
// bars take no focus, so a sighted touch or keyboard user could not read them. Every month's amount is now in a list under
// the chart that a native <details> opens on a tap or a key. This test checks the text that list draws, not an aria-label.
// Real: EarningsTab rendered to static markup, lib/money, the design stylesheets. Faked: nothing.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";

const TODAY = "2026-11-30";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const noop = () => {};
const PRIZE = "GPAYERR2PRIZEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const CLIENT = "GPAYERR2CLIENTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const pay = (from: string, date: string, amount: string, n: number): EarningPayment => ({
  id: `000000000000000000${n}-${date}`,
  txHash: String(n).repeat(64).slice(0, 64),
  date,
  occurredAt: `${date}T10:00:00Z`,
  amount,
  goal: "0.0000000",
  tax: "0.0000000",
  from,
  invoiceRef: "INV-1",
  rate: { rate: "1500.00", day: date },
});
const plans: Plans = { ...EMPTY_PLANS, sources: { [PRIZE]: { kind: "prize" } } };
const render = (ps: EarningPayment[], complete = true, coverageFrom = "2026-01-01T00:00:00Z") => {
  const pays = paysOf(ps);
  return renderToStaticMarkup(
    <EarningsTab today={TODAY} rate={{ rate: "1500.00", day: TODAY }} pays={pays} payers={payersOf(pays, plans.sources, TODAY)} plans={plans} spendUnits={U(200)} goalUnits={U(20)} complete={complete} coverageFrom={coverageFrom} onPayment={noop} onSource={noop} onWatch={noop} okd={() => undefined} />,
  );
};
/** The rows the month list draws, as [month, amount, note] in on-screen text. */
const rows = (html: string) => {
  const list = /<details class="mo-months">([\s\S]*?)<\/details>/.exec(html)?.[1];
  expect(list, "a month list under the chart").toBeDefined();
  return [...list!.matchAll(/<div class="rr" role="row"><span class="lt" role="cell"><b>(\w+)<\/b>(?:<span>([^<]*)<\/span>)?<\/span><span class="v" role="cell">([^<]*)<\/span><\/div>/g)].map((m) => [m[1], m[3], m[2] ?? ""]);
};

describe("Codex design1to1 R2: every month's amount is on screen without a mouse", () => {
  it("lists each month of the year with the amount the bar's tip says, and marks the prize month", () => {
    const html = render([pay(CLIENT, "2026-03-05", "1250.0000000", 1), pay(PRIZE, "2026-10-12", "25.0000000", 2), pay(CLIENT, "2026-11-20", "5.5000000", 3)]);
    const r = rows(html);
    expect(r.map((x) => x[0])).toEqual(["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November"]);
    expect(r[2]).toEqual(["March", "1,250.00 USDC", ""]);
    expect(r[1]).toEqual(["February", "0.00 USDC", ""]);
    expect(r[9]).toEqual(["October", "25.00 USDC", "With a prize or bounty"]);
    // The current month has no tip (its amount is drawn on the bar); the list still has it.
    expect(r[10]).toEqual(["November", "5.50 USDC", ""]);
    // Each past month's row says what its hover tip says.
    for (const [mo, amt, note] of r.slice(0, 10)) expect(html).toContain(`data-tip="${mo!.slice(0, 3)}: ${amt}${note ? ", with a prize or bounty" : ""}"`);
  });

  it("a month Caracal could not read says so, as its bar does, instead of an amount", () => {
    const r = rows(render([pay(CLIENT, "2026-11-25", "5.0000000", 1)], false, "2026-11-23T00:00:00Z"));
    expect(r[0]).toEqual(["January", "not read", ""]);
    expect(r[10]).toEqual(["November", "5.00 USDC since 23 Nov", ""]);
  });

  it("the list is a native disclosure: its summary is reachable by key and tap, with a focus ring and a 44px target", () => {
    const html = render([pay(CLIENT, "2026-10-12", "25.0000000", 1)]);
    expect(html).toMatch(/<details class="mo-months"><summary><span>Each month<\/span>/);
    const css = readFileSync(resolve(__dirname, "../src/styles/design/bridge-money.css"), "utf8");
    expect(css).toMatch(/\.mo-months > summary \{[^}]*min-height: 44px/);
    expect(css).toMatch(/\.mo-months > summary:focus-visible \{[^}]*outline: 2px solid/);
  });
});

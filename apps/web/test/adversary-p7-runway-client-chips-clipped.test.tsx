// Adversary p7 (Money port, e854df3 against 651a990): the "If income stopped" card's "Which client stops" chips cannot wrap,
// so with a few regular clients the row is wider than the card, the card clips it (.ms-body > div { overflow: hidden }) and,
// being a grid item, it also stretches the card's own column, which pushes the receipt above it (Spend pot, Bills and
// subscriptions, Lasts about) off the card's right edge.
//
// At 651a990 the group was `.mo-chips { display: flex; flex-wrap: wrap }`. The port gives Chips the design's `.qchips`, and
// invoices.css (the design's own file) says `.qchips { flex-wrap: nowrap; width: max-content }`, drawn for a mockup with two
// clients; Caracal has one chip per regular client, however many. Nothing in money.css or bridge-money.css lets it wrap.
// Measured in headless Chromium at 390px with 5 regular clients: the group is 669px inside a 358px card, chips 4 to 6 start
// past the card edge, and the runway receipt's amounts are clipped.
//
// Promise: docs/decisions.md 2026-12-01 "Money ... 1:1 port ... Display only: no word, number, link or condition changed"
// and the p1 to p6 rule "every control stays reachable, never a figure it did not" (a clipped figure and a clipped control).
//
// Real: EarningsTab to static markup with three regular clients (Neither plus three chips, four in all) and a bill, the
// real stylesheets read from disk, cascaded for the group's own classes and ancestors (specificity, then source order, in the
// order the Money page imports them). The group must be able to wrap, or scroll by itself.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const TODAY = "2026-11-30";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const noop = () => {};
const FROMS = ["GAAAA1111", "GBBBB2222", "GCCCC3333"].map((s) => s + "X".repeat(47));
const css = (f: string) => readFileSync(new URL(`../src/styles/design/${f}`, import.meta.url), "utf8");

const pays = paysOf(
  FROMS.flatMap((from, i) =>
    ["2026-11-10", "2026-10-10", "2026-09-10"].map((date) => ({
      id: `${i}-${date}`,
      txHash: "a".repeat(64),
      date,
      occurredAt: `${date}T10:00:00Z`,
      amount: "100.0000000",
      goal: "0.0000000",
      tax: "0.0000000",
      from,
      invoiceRef: "INV",
      rate: { rate: "1500.00", day: date },
    })),
  ),
);
const sources = Object.fromEntries(FROMS.map((f) => [f, { kind: "regular" as const }]));
const plans = { ...EMPTY_PLANS, sources, bills: [{ id: "b1", name: "Rent", kobo: BigInt(5_000_000), every: "month" as const, due: "2026-12-05" }] };
const html = renderToStaticMarkup(
  <EarningsTab today={TODAY} rate={{ rate: "1500.00", day: TODAY }} pays={pays} payers={payersOf(pays, sources, TODAY)} plans={plans} spendUnits={U(200)} goalUnits={U(20)} complete coverageFrom="2026-01-01T00:00:00Z" onPayment={noop} onSource={noop} onWatch={noop} okd={() => undefined} />,
);

type Rule = { sel: string; decl: Record<string, string>; order: number };

/** Top-level rules of a stylesheet in source order; at-rule blocks (@media and the like) are skipped. */
function rulesOf(src: string, from: number): Rule[] {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  let i = 0;
  let n = from;
  while (i < text.length) {
    const open = text.indexOf("{", i);
    if (open < 0) break;
    const prelude = text.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < text.length && depth > 0) {
      if (text[j] === "{") depth++;
      else if (text[j] === "}") depth--;
      j++;
    }
    if (!prelude.startsWith("@")) {
      const decl: Record<string, string> = {};
      for (const d of text.slice(open + 1, j - 1).split(";")) {
        const k = d.indexOf(":");
        if (k > 0) decl[d.slice(0, k).trim()] = d.slice(k + 1).trim();
      }
      out.push({ sel: prelude, decl, order: n++ });
    }
    i = j;
  }
  return out;
}

/** Split on commas that are not inside parentheses. */
function splitTop(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of s) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Expand the first :is(a, b) of a selector into one selector per alternative, until none is left. */
function expandIs(sel: string): string[] {
  const at = sel.indexOf(":is(");
  if (at < 0) return [sel];
  let depth = 0;
  let end = at + 3;
  for (; end < sel.length; end++) {
    if (sel[end] === "(") depth++;
    if (sel[end] === ")" && --depth === 0) break;
  }
  const inner = sel.slice(at + 4, end);
  return splitTop(inner).flatMap((alt) => expandIs(sel.slice(0, at) + alt + sel.slice(end + 1)));
}

/** The value a property gets for an element with `own` classes under ancestors carrying `up` classes (light theme, no media). */
function effective(prop: string, own: string[], up: Set<string>, rules: Rule[]): string | undefined {
  let best: { spec: number; order: number; value: string } | undefined;
  for (const r of rules) {
    const v = r.decl[prop];
    if (v === undefined) continue;
    for (const s0 of splitTop(r.sel).flatMap(expandIs)) {
      const compounds = s0.split(/\s*>\s*|\s+/).filter(Boolean);
      const classesOf = (c: string) => (/^(\.[A-Za-z0-9_-]+)+$/.test(c) ? c.slice(1).split(".") : null);
      const all = compounds.map(classesOf);
      if (all.some((c) => c === null)) continue;
      const last = all[all.length - 1]!;
      if (!last.every((c) => own.includes(c))) continue;
      if (!all.slice(0, -1).every((c) => c!.every((k) => up.has(k)))) continue;
      const spec = all.reduce((a, c) => a + c!.length, 0);
      if (!best || spec > best.spec || (spec === best.spec && r.order > best.order)) best = { spec, order: r.order, value: v };
    }
  }
  return best?.value;
}

describe("Money > Earnings > If income stopped: Which client stops", () => {
  it("can wrap (or scroll) so every client's chip and the receipt above it stay on the card", () => {
    const tag = /<div [^>]*aria-label="Which client stops"[^>]*>/.exec(html)?.[0];
    if (!tag) throw new Error("no Which client stops group in the markup");
    const own = /class="([^"]*)"/.exec(tag)![1]!.split(/\s+/);
    // The order the Money page imports them in (app.css and tokens are loaded for every page before these).
    const files = ["app.css", "profile.css", "invoices.css", "money.css", "bridge-money.css"];
    const rules = files.flatMap((f, k) => rulesOf(css(f), k * 100_000));
    // The group sits in the runway card: section.ms-card.ms-outs > div.ms-body > div, inside .mo-stack, .mo-panel and .mo.
    const up = new Set(["ms-card", "ms-outs", "ms-body", "mo-stack", "mo-panel", "mo", "main"]);
    const wrap = effective("flex-wrap", own, up, rules);
    const width = effective("width", own, up, rules);
    const overflowX = effective("overflow-x", own, up, rules) ?? effective("overflow", own, up, rules);
    const canWrap = wrap === "wrap" && width !== "max-content";
    const scrolls = overflowX === "auto" || overflowX === "scroll";
    expect(canWrap || scrolls, `Which client stops (${own.join(" ")}) draws flex-wrap ${wrap}, width ${width}, overflow-x ${overflowX}`).toBe(true);
  });
});

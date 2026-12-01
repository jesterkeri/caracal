// Adversary p16 (Money port, 7ea6af2 against 651a990): the Earnings "By month" chart still draws a bar for a month Caracal
// could not read, a 5px sliver, although the decisions row says an unread month draws NO bar.
//
// docs/decisions.md 2026-12-01 "Adversary p5 and p6": "an unread month draws no bar (its name sits where the label would be),
// a month read as 0.00 is a short pill (16%) that holds its name". earnings-tab.tsx gives an unread month `--h: 0%` and the
// class `zero`, and no label inside its .bar (the name sits outside, `bar-off`). The stylesheets then give that empty bar
//   .bar            { height: var(--h); padding-bottom: 10px; ... }            (app.css)
//   .mo-card .bar.zero { min-height: 0; }                                        (money.css)
//   .mo-card .bar.zero, .chart-card .bar.zero { padding-bottom: 5px; }           (bridge.css, added for the 0.00 pill's label)
// and app.css sets `*, *::before, *::after { box-sizing: border-box }`. A border-box height cannot be smaller than its own
// padding, so `height: 0%` with `padding-bottom: 5px` is drawn 5px tall: a pale pill where the month is "not read".
// The 5px padding exists for the label that only a month read as 0.00 carries; the unread bar has no label to make room for.
//
// Promise: docs/decisions.md 2026-12-01 p5/p6 row (above) and "never a figure it did not" (a bar's height is a figure shown).
//
// Real: EarningsTab to static markup, the real stylesheets read from disk and cascaded (specificity, !important, source order,
// in the order the app loads them: layout.tsx then the Money page's imports) for the bar's own element and its real ancestors
// read from the markup. The same cascade gives the month read as 0.00 its pill, as the control.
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
const FROM = "GPAYERP16CHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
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

type Node = { tag: string; cls: string[] };
type Rule = { sel: string; decl: Record<string, string>; order: number };

/** The element chain (outermost first) down to the element whose opening tag starts at `at`, read from the markup. */
function chainAt(html: string, at: number): Node[] {
  const stack: Node[] = [];
  const re = /<(\/?)([a-z0-9]+)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && m.index <= at) {
    const [, close, tag, attrs, self] = m;
    if (close) {
      for (let k = stack.length - 1; k >= 0; k--)
        if (stack[k]!.tag === tag) {
          stack.length = k;
          break;
        }
    } else if (!self && !["br", "input", "img", "use", "path"].includes(tag!)) {
      stack.push({ tag: tag!, cls: (/class="([^"]*)"/.exec(attrs!)?.[1] ?? "").split(/\s+/).filter(Boolean) });
    }
  }
  return stack;
}

/** Rules of a stylesheet in source order; at-rules are skipped except a max-width block narrower than a laptop, which is not read. */
function rulesOf(src: string, from: number): Rule[] {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  let n = from;
  let i = 0;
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

const compound = (c: string) => {
  const m = /^([a-z0-9*]*)((?:\.[A-Za-z0-9_-]+)*)$/.exec(c);
  return m ? { tag: m[1] || null, cls: m[2]!.split(".").filter(Boolean) } : null;
};

function matches(parts: string[], chain: Node[], end: number): boolean {
  const c = compound(parts[parts.length - 1]!);
  const el = chain[end];
  if (!c || !el || (c.tag && c.tag !== "*" && c.tag !== el.tag) || !c.cls.every((k) => el.cls.includes(k))) return false;
  if (parts.length === 1) return true;
  const comb = parts[parts.length - 2]!;
  const rest = parts.slice(0, -2);
  if (comb === ">") return matches(rest, chain, end - 1);
  for (let k = end - 1; k >= 0; k--) if (matches(rest, chain, k)) return true;
  return false;
}

/** The value `prop` gets for the last element of the chain: important, then specificity, then source order. */
function effective(prop: string, chain: Node[], rules: Rule[]): string | undefined {
  let best: { key: number[]; value: string } | undefined;
  for (const r of rules) {
    const raw = r.decl[prop];
    if (raw === undefined) continue;
    for (const sel of r.sel.split(",").map((s) => s.trim())) {
      if (/[:[+~]/.test(sel)) continue;
      const parts = sel
        .replace(/\s*>\s*/g, " > ")
        .split(/\s+/)
        .filter(Boolean)
        .flatMap((p, i, a) => (i > 0 && p !== ">" && a[i - 1] !== ">" ? [" ", p] : [p]));
      if (!matches(parts, chain, chain.length - 1)) continue;
      const imp = /!important\s*$/.test(raw);
      const cs = parts.filter((p) => p !== ">" && p !== " ").map((p) => compound(p)!);
      const key = [imp ? 1 : 0, cs.reduce((a, c) => a + c.cls.length, 0), cs.reduce((a, c) => a + (c.tag && c.tag !== "*" ? 1 : 0), 0), r.order];
      const wins = !best || (() => { for (let k = 0; k < key.length; k++) if (key[k] !== best!.key[k]) return key[k]! > best!.key[k]!; return false; })();
      if (wins) best = { key, value: raw.replace(/\s*!important\s*$/, "") };
    }
  }
  return best?.value;
}

// layout.tsx: tokens, app, bridge; then the Money page: profile, invoices, money, bridge-money.
const rules = ["app.css", "bridge.css", "profile.css", "invoices.css", "money.css", "bridge-money.css"].flatMap((f, k) => rulesOf(css(f), k * 100_000));
const px = (v: string | undefined) => (v === undefined || v === "0" ? 0 : Number(/^(-?[\d.]+)px$/.exec(v)?.[1] ?? NaN));

/** The px height the browser draws for the .bar inside the bar-col whose tooltip starts with `tip` (null when the column has no .bar). */
function drawnHeight(html: string, tip: string): number | null {
  const col = new RegExp(`<div class="bar-col[^"]*" style="--h:([0-9.]+)%[^"]*"[^>]*data-tip="${tip}`).exec(html);
  if (!col) throw new Error(`no column with tip ${tip}`);
  const barAt = html.indexOf('<div class="bar ', col.index);
  const nextCol = html.indexOf('<div class="bar-col', col.index + 1);
  if (barAt < 0 || (nextCol >= 0 && barAt > nextCol)) return null;
  const chain = chainAt(html, barAt);
  const cardH = px(effective("height", [{ tag: "div", cls: ["mo-card"] }, { tag: "div", cls: ["bars", "grow"] }], rules));
  const cardPad = Number(/^(\d+)px/.exec(effective("padding", [{ tag: "div", cls: ["mo-card"] }, { tag: "div", cls: ["bars", "grow"] }], rules) ?? "")?.[1]);
  const content = cardH - cardPad;
  const minH = px(effective("min-height", chain, rules));
  const padB = px(effective("padding-bottom", chain, rules));
  const boxSizing = effective("box-sizing", [...chain.slice(-1)], rules);
  const wanted = Math.max(minH, (Number(col[1]) / 100) * content);
  // A border-box element is never drawn shorter than its own padding; a content-box one is that much taller.
  return boxSizing === "border-box" ? Math.max(wanted, padB) : wanted + padB;
}

describe("adversary p16: an unread month in the Earnings chart draws no bar", () => {
  // Only the last 7 days are readable: 23 Nov on. January to October are not read; November holds 250 USDC.
  const partial = render([pay("2026-11-25", "250.0000000")], false, "2026-11-23T09:00:00Z");
  // Whole history: January is read, and empty.
  const whole = render([pay("2026-11-25", "250.0000000"), pay("2026-10-12", "25.0000000")], true, "2026-01-01T00:00:00Z");

  it("control: January is 'not read' with a partial history and drawn as a pill (about 25px of the 154px) when read as 0.00", () => {
    expect(partial).toContain("Jan: not read");
    expect(whole).toContain("Jan: 0.00 USDC");
    const pill = drawnHeight(whole, "Jan: 0.00");
    expect(pill).toBeGreaterThan(20);
    expect(pill).toBeLessThan(30);
  });

  it("a month that could not be read has no drawn bar (decisions row p5/p6: 'an unread month draws no bar')", () => {
    const h = drawnHeight(partial, "Jan: not read");
    expect(h === null || h === 0, `the unread month's bar is drawn ${h}px tall`).toBe(true);
  });
});

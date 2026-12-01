// Adversary p14 (Money port, 0b37ddc against 651a990): on a phone the second line of a bill or subscription row in the
// Spending stack is cut off with an ellipsis, and the words that are cut are the ones that carry the information.
//
// A quarterly bill's line reads "Every 3 months, due 12 Dec"; a yearly subscription's reads "Renews 3 Dec, yearly". The port
// gives the row the design's `.mo-li .lt > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }`
// (styles/design/money.css). In a row beside a 40px icon, a monthly amount and a chevron, a 390px phone leaves about 117px
// for the text, and the line needs 178px: it shows "Every 3 months,..." and the due date is gone. The subscription's shows
// "Renews 3 Dec, ye..." and "yearly" is gone. At 651a990 `.mo-lt > span` had no nowrap, so the line wrapped and every word
// stayed. Measured in headless Chromium with the real stylesheets (390px: line 178px wide, box 117px; 360px: box 87px;
// at 1280px the box is 270px and the line fits, so only phones lose it).
//
// The same family as adversary p12 (a payer's address cut with an ellipsis in the same lists, fixed in
// styles/design/bridge-money.css by letting it wrap): a row's words must not be clipped on a phone.
//
// Promise: docs/decisions.md 2026-12-01 "Money ... 1:1 port ... Display only: no word ... changed" and "every state that
// existed ... still shows what it showed" (a due date or "yearly" the screen no longer shows is a word changed).
//
// Real: SpendingTab to static markup with a quarterly bill and a yearly subscription, the real stylesheets read from disk,
// cascaded (specificity, !important, then source order, in the order the Money page imports them) for the line's own
// element and its real ancestors read from the markup, phone rules only (max-width media blocks are included).
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { safeToSpend } from "../src/lib/money/math";
import type { Plans } from "../src/lib/money/plans";

const TODAY = "2026-11-30";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const noop = () => {};
const css = (f: string) => readFileSync(new URL(`../src/styles/design/${f}`, import.meta.url), "utf8");

const plans: Plans = {
  goals: [],
  gi: 0,
  bills: [{ id: "b1", name: "Electricity", kobo: BigInt(45_000_000), every: "quarter", due: "2026-12-12" }],
  subs: [{ id: "s1", name: "Design tool", cur: "usd", amount: U(12), every: "year", renew: "2026-12-03" }],
  sources: {},
};
const safe = safeToSpend({ spendUnits: U(1000), goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: plans.bills, subs: plans.subs, taxEstimateKobo: BigInt(0), rate: "1500.00", today: TODAY });
const html = renderToStaticMarkup(<SpendingTab today={TODAY} rate={{ rate: "1500.00", day: TODAY }} plans={plans} spendUnits={U(1000)} safe={safe} taxSeen={null} taxWait={null} onBill={noop} onSub={noop} />);

type Node = { tag: string; cls: string[] };

/** The element chain (outermost first, ending at the element whose own text is `text`) read from the markup. */
function chainTo(text: string): Node[] {
  const at = html.indexOf(`>${text}</`);
  if (at < 0) throw new Error(`no element with the text ${text}`);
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

type Rule = { sel: string; decl: Record<string, string>; order: number };

/** Rules of a stylesheet in source order; a max-width @media block is read as if it applied (a phone), other at-rules are skipped. */
function rulesOf(src: string, from: number): Rule[] {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  let n = from;
  const walk = (s: string) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf("{", i);
      if (open < 0) break;
      const prelude = s.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < s.length && depth > 0) {
        if (s[j] === "{") depth++;
        else if (s[j] === "}") depth--;
        j++;
      }
      const body = s.slice(open + 1, j - 1);
      if (prelude.startsWith("@media")) {
        if (/max-width/.test(prelude) && !/min-width/.test(prelude)) walk(body);
      } else if (!prelude.startsWith("@")) {
        const decl: Record<string, string> = {};
        for (const d of body.split(";")) {
          const k = d.indexOf(":");
          if (k > 0) decl[d.slice(0, k).trim()] = d.slice(k + 1).trim();
        }
        out.push({ sel: prelude, decl, order: n++ });
      }
      i = j;
    }
  };
  walk(text);
  return out;
}

const compound = (c: string) => {
  const m = /^([a-z0-9]*)((?:\.[A-Za-z0-9_-]+)*)$/.exec(c);
  return m ? { tag: m[1] || null, cls: m[2]!.split(".").filter(Boolean) } : null;
};

/** Whether `parts` (compounds and ">" or " " combinators, left to right) match the chain ending at index `end`. */
function matches(parts: string[], chain: Node[], end: number): boolean {
  const c = compound(parts[parts.length - 1]!);
  const el = chain[end];
  if (!c || !el || (c.tag && c.tag !== el.tag) || !c.cls.every((k) => el.cls.includes(k))) return false;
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
      if (/[:[*+~]/.test(sel)) continue;
      // Compounds with an explicit " " or ">" between each pair.
      const parts = sel
        .replace(/\s*>\s*/g, " > ")
        .split(/\s+/)
        .filter(Boolean)
        .flatMap((p, i, a) => (i > 0 && p !== ">" && a[i - 1] !== ">" ? [" ", p] : [p]));
      if (!matches(parts, chain, chain.length - 1)) continue;
      const imp = /!important\s*$/.test(raw);
      const cs = parts.filter((p) => p !== ">" && p !== " ").map((p) => compound(p)!);
      const key = [imp ? 1 : 0, cs.reduce((a, c) => a + c.cls.length, 0), cs.reduce((a, c) => a + (c.tag ? 1 : 0), 0), r.order];
      const wins = !best || (() => { for (let i = 0; i < key.length; i++) if (key[i] !== best!.key[i]) return key[i]! > best!.key[i]!; return false; })();
      if (wins) best = { key, value: raw.replace(/\s*!important\s*$/, "") };
    }
  }
  return best?.value;
}

// The order the Money page imports them in (app.css is loaded for every page before these).
const rules = ["app.css", "profile.css", "invoices.css", "money.css", "bridge-money.css"].flatMap((f, k) => rulesOf(css(f), k * 100_000));

describe("Money > Spending: the words under a bill's or a subscription's name on a phone", () => {
  it("control: the markup has both lines, in a row of the stack, and the cascade reads the stack's own rule for them", () => {
    expect(html).toContain(">Every 3 months, due 12 Dec</");
    expect(html).toContain(">Renews 3 Dec, yearly</");
    const chain = chainTo("Every 3 months, due 12 Dec");
    expect(chain.map((n) => n.tag).slice(-3)).toEqual(["button", "span", "span"]);
    // money.css: `.ms-body .lt > span, .ms-body .mo-end small { color: inherit; opacity: 0.7 }` reaches this line.
    expect(effective("opacity", chain, rules)).toBe("0.7");
  });

  it.each(["Every 3 months, due 12 Dec", "Renews 3 Dec, yearly"])("%s can wrap, so a narrow row does not cut it off", (line) => {
    const chain = chainTo(line);
    const ws = effective("white-space", chain, rules);
    const clipped = ws === "nowrap" && (effective("text-overflow", chain, rules) === "ellipsis" || effective("overflow", chain, rules) === "hidden");
    expect(clipped, `the line draws white-space ${ws}, overflow ${effective("overflow", chain, rules)}, text-overflow ${effective("text-overflow", chain, rules)}`).toBe(false);
  });
});

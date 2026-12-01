// Adversary p25 (3a89ee3 against 651a990): on a phone the second line of a row in Home's "Paid" list ("<invoice>, <date>") is
// cut off with an ellipsis, and what is cut is the information. A payment's invoice reference and the day it arrived are on
// screen nowhere else on a phone: the design's .pay-col cells (Invoice, Paid) are display:none below 1024px, the row's
// .pay-main small is display:none, and the row's date shows in no other element.
//
// The port takes the design's `.pay-main span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }`
// (styles/design/app.css). Beside a 42px initials tile and the amounts, a 390px phone leaves the line about 150px, so a real
// reference such as INV-2026-ACME-RETAINER-0007 shows "INV-2026-ACME-RET..." and the date is gone. At 651a990 the same line was
// `.mo-lt > span` (money.css, no nowrap), so it wrapped and every word stayed.
//
// The same family as adversary p12 and p14, which fixed this on Money and Cash out lists in styles/design/bridge-money.css (a
// payer's address, "Every 3 months, due 12 Dec"). Home does not load bridge-money.css, so its Paid list was never covered.
//
// Promise: docs/decisions.md 2026-12-01 "Adversary p14 ..." (a row's words must not be clipped on a phone: "the cut words were
// the information") and the port's rule that no figure or sentence differs from 651a990.
//
// Real: HomePage to static markup with one payment whose reference is long, the real stylesheets the Home route gets (layout:
// app.css, bridge.css; page: money/money.css), cascaded (important, specificity, source order) for the line's own element and
// its ancestors read from the markup, phone rules only. Faked: the useMoney hook (fixed state), today's date, the snackbar.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP25HOMEPAIDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const PAYER = "GPAYERP25HOMEPAIDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const REF = "INV-2026-ACME-RETAINER-0007";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
const payment = { id: "0000000000000001-0000000001", txHash: "1".repeat(64), date: "2026-11-27", occurredAt: "2026-11-27T10:00:00Z", amount: "250.0000000", goal: "0.0000000", tax: "0.0000000", from: PAYER, invoiceRef: REF, rate };
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "present", split: "CSPLITP25", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
  earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP25", payments: [payment], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
  plans: { ok: true, plans: EMPTY_PLANS },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

const html = renderToStaticMarkup(<HomePage />);
const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

type Node = { tag: string; cls: string[] };

/** The element chain (outermost first, ending at the element whose own text starts with `text`) read from the markup. */
function chainTo(text: string): Node[] {
  const at = html.indexOf(`>${text}`);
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

// What the Home route loads: the layout's app.css and bridge.css, then the page's own money/money.css.
const rules = ["../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/app/money/money.css"].flatMap((f, k) => rulesOf(css(f), k * 100_000));

describe("Home > Paid: the invoice and date line under a payer on a phone", () => {
  it("control: the row draws the reference and the date in .pay-main's span, and the cascade reads the design's rule for it", () => {
    expect(html).toContain(`>${REF}, `);
    expect(html).toContain(">27 Nov<");
    const chain = chainTo(`${REF}, `);
    expect(chain.map((n) => n.tag).slice(-3)).toEqual(["a", "span", "span"]);
    expect(chain[chain.length - 2]!.cls).toContain("pay-main");
    // app.css: `.pay-main span, .pay-main small { font-size: var(--text-small); ... }` reaches this line.
    expect(effective("font-size", chain, rules)).toBe("var(--text-small)");
  });

  it("control: the Invoice and Paid cells, the only other place the reference is drawn, are display:none on a phone", () => {
    const cell = chainTo(`${REF}</`);
    expect(cell[cell.length - 1]!.cls).toContain("pay-col");
    expect(effective("display", cell, rules)).toBe("none");
  });

  it("the line can wrap, so a narrow row does not cut the reference and the date off", () => {
    const chain = chainTo(`${REF}, `);
    const ws = effective("white-space", chain, rules);
    const clipped = ws === "nowrap" && (effective("text-overflow", chain, rules) === "ellipsis" || effective("overflow", chain, rules) === "hidden");
    expect(clipped, `the line draws white-space ${ws}, overflow ${effective("overflow", chain, rules)}, text-overflow ${effective("text-overflow", chain, rules)}`).toBe(false);
  });
});

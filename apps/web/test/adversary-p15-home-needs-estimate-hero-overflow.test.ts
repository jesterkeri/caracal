// Adversary p15 (Home, 0b37ddc against 651a990): with no current tax estimate, Home's Safe to spend card says "Needs a tax
// estimate" in the hero figure's type, which cannot wrap, so on a phone the phrase runs far past the card.
//
// 651a990 drew that phrase as `mo-big mo-na`: 1.75rem. The port draws it as `money-hero hero-na`. `.hero-na` has no rule in any
// stylesheet, so the design's `.money-hero` applies unchanged: white-space: nowrap, weight 300, and on phones font-size
// clamp(2.5rem, 13vw, 3.4rem) (app.css, the "v41 compact Safe to spend" block; 5.5rem on laptops). The phrase is 20 characters:
// measured with Poppins Light (Google Fonts v24, TTF pxiByp8kv8JHgFVrLDz8Z1xlEA, advances summed from the hmtx table, letter
// spacing -0.055em as app.css sets), it is 9.39em wide, so 476px at 390px wide, inside a card whose text area is 322px
// (390 - 2 x 16px gutter - 2 x 18px card padding). White text past the card's edge lands on the light page, so the end of the
// phrase is unreadable and the page scrolls sideways. Every person without a tax estimate sees this state on Home.
//
// Promise: docs/decisions.md 1 Dec ("no word, number, link or condition changed otherwise; every state that existed ...
// still shows what it showed"; a page must not show "text overlapping or cut" after the stylesheet change).
//
// Real: HomePage (run as a function through the d1 harness) for the element and its ancestors' classes; the real stylesheets
// read from disk and cascaded by the small resolver below (unlayered rules, specificity by class count, source order, media
// queries by viewport width). Faked: React's useState and useMemo, the useMoney hook (fixed state), today's date, the
// snackbar hook. A fix passes by letting the phrase wrap (white-space) or by making it small enough to fit.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-29", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP15HEROAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = { rate: "1500.00", day: TODAY };
const PHRASE = "Needs a tax estimate";
/** Width of PHRASE in Poppins Light at letter-spacing -0.055em, in em (measured from the font file, see the header). */
const PHRASE_EM = 9.39;

// ---------------------------------------------------------------------------------------------------------------------
// A small cascade over the app's own stylesheets, enough for class selectors and the viewport width.
type Decl = { prop: string; value: string; important: boolean };
type Rule = { compounds: string[][]; specificity: number; order: number; decls: Decl[]; min: number; max: number; layered: boolean };

const SHEETS = ["src/app/globals.css", "src/styles/design/tokens.css", "src/styles/design/app.css", "src/styles/design/bridge.css", "src/app/money/money.css"];

function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseDecls(body: string): Decl[] {
  return splitTop(body, ";")
    .map((d) => {
      const i = d.indexOf(":");
      if (i < 0) return null;
      let value = d.slice(i + 1).trim();
      const important = /!important\s*$/.test(value);
      value = value.replace(/!important\s*$/, "").trim();
      return { prop: d.slice(0, i).trim(), value, important };
    })
    .filter((d): d is Decl => d !== null && d.prop !== "");
}

function mediaRange(q: string): { min: number; max: number } | null {
  const m = /^\(\s*(min|max)-width:\s*([\d.]+)px\s*\)(?:\s*and\s*\(\s*(min|max)-width:\s*([\d.]+)px\s*\))?$/.exec(q.trim());
  if (!m) return null;
  let min = 0;
  let max = Infinity;
  if (m[1] === "min") min = Number(m[2]);
  else max = Number(m[2]);
  if (m[3]) {
    if (m[3] === "min") min = Number(m[4]);
    else max = Number(m[4]);
  }
  return { min, max };
}

function parseSheet(css: string, rules: Rule[], vars: Map<string, string>, min = 0, max = Infinity, layered = false) {
  const t = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let k = 0;
  while (k < t.length) {
    const open = t.indexOf("{", k);
    if (open < 0) break;
    const head = t.slice(k, open).trim();
    let depth = 0;
    let end = open;
    for (; end < t.length; end++) {
      if (t[end] === "{") depth++;
      else if (t[end] === "}" && --depth === 0) break;
    }
    const body = t.slice(open + 1, end);
    k = end + 1;
    if (head.startsWith("@media")) {
      const r = mediaRange(head.slice(6));
      if (r) parseSheet(body, rules, vars, Math.max(min, r.min), Math.min(max, r.max), layered);
      continue;
    }
    if (head.startsWith("@layer")) {
      parseSheet(body, rules, vars, min, max, true);
      continue;
    }
    if (head.startsWith("@")) continue;
    const decls = parseDecls(body);
    for (const sel of head.split(",").map((s) => s.trim())) {
      if (sel === ":root") for (const d of decls) if (d.prop.startsWith("--") && !vars.has(d.prop)) vars.set(d.prop, d.value);
      if (/[>+~:\[#*]/.test(sel)) continue;
      const compounds = sel.split(/\s+/).map((c) => c.split(".").filter(Boolean));
      if (compounds.some((c) => c.length === 0 || c.some((n) => !/^[\w-]+$/.test(n)))) continue;
      if (!/^(\.[\w-]+)+(\s+(\.[\w-]+)+)*$/.test(sel)) continue;
      rules.push({ compounds, specificity: compounds.reduce((a, c) => a + c.length, 0), order: rules.length, decls, min, max, layered });
    }
  }
}

function loadCascade() {
  const rules: Rule[] = [];
  const vars = new Map<string, string>();
  for (const f of SHEETS) parseSheet(readFileSync(resolve(__dirname, "..", f), "utf8"), rules, vars);
  return { rules, vars };
}

/** True when cascade key `a` (important, unlayered, specificity, source order) beats `b`. */
function later(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

/** The value a property resolves to for an element with `classes` under ancestors `up` (outermost first), at viewport `vw`. */
function cascade(c: ReturnType<typeof loadCascade>, prop: string, classes: string[], up: string[][], vw: number): string | null {
  let best: { key: number[]; value: string } | null = null;
  for (const r of c.rules) {
    if (vw < r.min || vw > r.max) continue;
    const last = r.compounds[r.compounds.length - 1]!;
    if (!last.every((n) => classes.includes(n))) continue;
    let ai = 0;
    let ok = true;
    for (const comp of r.compounds.slice(0, -1)) {
      let hit = false;
      while (ai < up.length) if (comp.every((n) => up[ai++]!.includes(n))) { hit = true; break; }
      if (!hit) { ok = false; break; }
    }
    if (!ok) continue;
    for (const d of r.decls) {
      if (d.prop !== prop) continue;
      const key = [d.important ? 1 : 0, r.layered ? 0 : 1, r.specificity, r.order];
      if (!best || later(key, best.key)) best = { key, value: d.value };
    }
  }
  return best ? best.value : null;
}

function len(c: ReturnType<typeof loadCascade>, value: string, vw: number): number | null {
  let v = value.trim();
  for (let i = 0; i < 5 && /var\(/.test(v); i++) v = v.replace(/var\((--[\w-]+)[^)]*\)/g, (_, n: string) => c.vars.get(n) ?? "NaN");
  const one = (s: string): number | null => {
    s = s.trim();
    let m = /^(-?[\d.]+)px$/.exec(s);
    if (m) return Number(m[1]);
    m = /^(-?[\d.]+)rem$/.exec(s);
    if (m) return Number(m[1]) * 16;
    m = /^(-?[\d.]+)vw$/.exec(s);
    if (m) return (Number(m[1]) * vw) / 100;
    if (s === "0") return 0;
    const f = /^(clamp|min|max)\((.*)\)$/.exec(s);
    if (!f) return null;
    const a = splitTop(f[2]!, ",").map(one);
    if (a.some((x) => x === null)) return null;
    const n = a as number[];
    return f[1] === "clamp" ? Math.max(n[0]!, Math.min(n[1]!, n[2]!)) : f[1] === "min" ? Math.min(...n) : Math.max(...n);
  };
  return one(v);
}

/** Left and right of a padding shorthand (1 to 4 values), in px. */
function sidePadding(c: ReturnType<typeof loadCascade>, classes: string[], up: string[][], vw: number): number {
  const v = cascade(c, "padding", classes, up, vw);
  if (v === null) return 0;
  const p = splitTop(v.replace(/var\((--[\w-]+)[^)]*\)/g, (_, n: string) => c.vars.get(n) ?? "NaN"), " ").filter(Boolean);
  const side = p.length === 1 ? p[0]! : p.length === 2 || p.length === 3 ? p[1]! : p[1]!;
  return len(c, side, vw) ?? 0;
}

// ---------------------------------------------------------------------------------------------------------------------
type El = { type: unknown; props: Record<string, unknown> };
const isEl = (n: unknown): n is El => typeof n === "object" && n !== null && "props" in n && "type" in n;
const classesOf = (e: El) => (typeof e.props.className === "string" ? e.props.className.split(/\s+/).filter(Boolean) : []);

/** The classes of the smallest element whose own words are `words`, and of each element above it (outermost first). */
function pathTo(n: unknown, words: string, up: string[][] = []): { self: string[]; up: string[][] } | null {
  if (Array.isArray(n)) {
    for (const c of n) {
      const r = pathTo(c, words, up);
      if (r) return r;
    }
    return null;
  }
  if (!isEl(n)) return null;
  const kids = n.props.children;
  if (text(kids) === words && typeof n.type === "string") return { self: classesOf(n), up };
  return pathTo(kids, words, [...up, classesOf(n)]);
}

function homeWithoutEstimate() {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP15", ledger: 100, pots: { tax: BigInt(0), goal: BigInt(0), spend: BigInt(1_000_000_000) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP15", payments: [], today: RATE, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: `${TODAY}T00:00:00Z` }, complete: true } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return mount(HomePage as (p: unknown) => unknown, {})();
}

describe("adversary p15: Home's 'Needs a tax estimate' hero text fits its card on a phone", () => {
  const tree = homeWithoutEstimate();
  const found = pathTo(tree, PHRASE);
  const sheets = loadCascade();

  it("control: Home says 'Needs a tax estimate' inside the hero card", () => {
    expect(text(tree)).toContain(PHRASE);
    expect(found).not.toBeNull();
    expect(found!.up.some((c) => c.includes("hero"))).toBe(true);
  });

  for (const vw of [360, 390]) {
    it(`at ${vw}px wide the phrase either wraps or fits the card's text area`, () => {
      const self = found!.self;
      const up = found!.up;
      const ws = cascade(sheets, "white-space", self, up, vw) ?? "normal";
      const fontPx = len(sheets, cascade(sheets, "font-size", self, up, vw) ?? "1rem", vw)!;
      expect(Number.isFinite(fontPx)).toBe(true);
      // The card's text area: the page's side gutters, then the hero's own side padding.
      const main = sidePadding(sheets, ["main"], [], vw);
      const hero = sidePadding(sheets, up.find((c) => c.includes("hero"))!, up.slice(0, up.findIndex((c) => c.includes("hero"))), vw);
      const room = vw - 2 * main - 2 * hero;
      const need = PHRASE_EM * fontPx;
      const wraps = !/^(nowrap|pre)$/.test(ws);
      expect(wraps || need <= room, `"${PHRASE}" is ${need.toFixed(0)}px wide on one line (white-space ${ws}, font ${fontPx.toFixed(1)}px) in a ${room.toFixed(0)}px text area`).toBe(true);
    });
  }
});

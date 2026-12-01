// The Money page's plans: goals, bills, subscriptions, what kind of income each payer is, and the last tax estimate.
// They are the person's own notes, never signed and never on chain, kept in this browser for this wallet. Nothing
// here moves money. A record that cannot be read is reported, never guessed at or silently replaced.

import type { Unclassified } from "@/lib/tax/chain-payments";
import type { Bill, Every, Goal, Sub } from "./math";

export type Kind = "regular" | "project" | "prize";
/** `okd`: the month ("YYYY-MM") the person said a late payment is on its way, so the alert stays quiet until the next month. */
export type Source = { kind: Kind; ended?: boolean; okd?: string };

/**
 * The last tax estimate the Tax page made for this wallet. `asOf`: when it was made (the server's clock). `through`: the
 * instant it counted payments through, the close time of the newest ledger it read (its coverage.to). A payment closing
 * after `through` is in no estimate, even one before `asOf`, so it makes the estimate outdated (adversary d18). A record
 * without `through` cannot show what it counted, so it is never current.
 */
export type TaxSeen = { totalKobo: bigint; asOf: string; through?: string; taxYear: number };

export type Plans = {
  goals: Goal[];
  /** The goal shown. */
  gi: number;
  bills: Bill[];
  subs: Sub[];
  /** Keyed by the payer's address. */
  sources: Record<string, Source>;
};

export const EMPTY_PLANS: Plans = { goals: [], gi: 0, bills: [], subs: [], sources: {} };
export const MAX_GOALS = 3;

const key = (wallet: string) => `caracal-money-v1:${wallet}`;
const taxKey = (wallet: string) => `caracal-tax-seen-v1:${wallet}`;

type Store = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Wide enough for every amount the sheets accept (USDC: 15 whole digits and 7 decimals; naira: 15 and 2), so what
// they save always reads back (adversary d3). writePlans also refuses a record readPlans would refuse.
const INT = /^\d{1,22}$/;
const str = (v: unknown, max = 80): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
export const isDay = (v: unknown): v is string => typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const big = (v: unknown): bigint | null => (typeof v === "string" && INT.test(v) ? BigInt(v) : null);
const EVERY = new Set<Every>(["month", "quarter", "year"]);
const KINDS = new Set<Kind>(["regular", "project", "prize"]);

function goalOf(v: unknown): Goal | null {
  if (typeof v !== "object" || v === null) return null;
  const g = v as Record<string, unknown>;
  const target = big(g.target);
  if (!str(g.id) || !str(g.name) || target === null || target <= BigInt(0) || !isDay(g.by)) return null;
  if (typeof g.share !== "number" || !Number.isInteger(g.share) || g.share < 1 || g.share > 100) return null;
  return { id: g.id, name: g.name, target, by: g.by, share: g.share };
}
function billOf(v: unknown): Bill | null {
  if (typeof v !== "object" || v === null) return null;
  const b = v as Record<string, unknown>;
  const kobo = big(b.kobo);
  if (!str(b.id) || !str(b.name) || kobo === null || kobo <= BigInt(0) || !EVERY.has(b.every as Every) || !isDay(b.due)) return null;
  return { id: b.id, name: b.name, kobo, every: b.every as Every, due: b.due };
}
function subOf(v: unknown): Sub | null {
  if (typeof v !== "object" || v === null) return null;
  const s = v as Record<string, unknown>;
  const amount = big(s.amount);
  if (!str(s.id) || !str(s.name) || amount === null || amount <= BigInt(0) || (s.cur !== "usd" && s.cur !== "ngn") || (s.every !== "month" && s.every !== "year") || !isDay(s.renew)) return null;
  return { id: s.id, name: s.name, cur: s.cur, amount, every: s.every, renew: s.renew };
}

/** Every item must read, or the whole record is refused: a plan half read would put a wrong Safe to spend on screen. */
function all<T>(v: unknown, of: (x: unknown) => T | null, max: number): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const out: T[] = [];
  for (const x of v) {
    const t = of(x);
    if (t === null) return null;
    out.push(t);
  }
  return out;
}

export type PlansRead = { ok: true; plans: Plans } | { ok: false; reason: "unreadable" | "blocked" };

export function readPlans(store: Store, wallet: string): PlansRead {
  let raw: string | null;
  try {
    raw = store.getItem(key(wallet));
  } catch {
    return { ok: false, reason: "blocked" };
  }
  if (raw === null) return { ok: true, plans: EMPTY_PLANS };
  return parsePlans(raw);
}

function parsePlans(raw: string): PlansRead {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (typeof v !== "object" || v === null) return { ok: false, reason: "unreadable" };
  const p = v as Record<string, unknown>;
  const goals = all(p.goals, goalOf, MAX_GOALS);
  const bills = all(p.bills, billOf, 50);
  const subs = all(p.subs, subOf, 50);
  if (!goals || !bills || !subs || typeof p.gi !== "number" || typeof p.sources !== "object" || p.sources === null || Array.isArray(p.sources)) return { ok: false, reason: "unreadable" };
  const sources: Record<string, Source> = {};
  for (const [k, s] of Object.entries(p.sources as Record<string, unknown>)) {
    const o = s as Record<string, unknown> | null;
    if (typeof o !== "object" || o === null || !KINDS.has(o.kind as Kind) || (o.ended !== undefined && typeof o.ended !== "boolean") || (o.okd !== undefined && !(typeof o.okd === "string" && /^\d{4}-\d{2}$/.test(o.okd))))
      return { ok: false, reason: "unreadable" };
    sources[k] = { kind: o.kind as Kind, ...(o.ended ? { ended: true } : {}), ...(typeof o.okd === "string" ? { okd: o.okd } : {}) };
  }
  // Shares of more than one goal must add up to 100; one goal always has all of it.
  if (goals.length === 1 && goals[0]!.share !== 100) return { ok: false, reason: "unreadable" };
  if (goals.length > 1 && goals.reduce((a, g) => a + g.share, 0) !== 100) return { ok: false, reason: "unreadable" };
  const gi = Number.isInteger(p.gi) && p.gi >= 0 && p.gi < Math.max(1, goals.length) ? p.gi : 0;
  return { ok: true, plans: { goals, gi, bills, subs, sources } };
}

const toJson = (p: Plans) =>
  JSON.stringify({
    goals: p.goals.map((g) => ({ ...g, target: g.target.toString() })),
    gi: p.gi,
    bills: p.bills.map((b) => ({ ...b, kobo: b.kobo.toString() })),
    subs: p.subs.map((s) => ({ ...s, amount: s.amount.toString() })),
    sources: p.sources,
  });

/** True when two plans hold the same items, whatever order their fields were built in. */
export function samePlans(a: Plans, b: Plans): boolean {
  const norm = (p: Plans) => {
    const r = parsePlans(toJson(p));
    return r.ok ? toJson(r.plans) : null;
  };
  const x = norm(a);
  return x !== null && x === norm(b);
}

/** What savePlans answers: true when kept, false when this browser did not keep it, "changed" when another tab saved first. */
export type SaveResult = boolean | "changed";
export const PLANS_CHANGED = "Your plans were changed in another tab, so nothing changed here. They now show as that tab left them: check them and try again.";

/** Saves the plans and reads them back. False when this browser did not keep them exactly. */
export function writePlans(store: Store, wallet: string, plans: Plans): boolean {
  const text = toJson(plans);
  if (!parsePlans(text).ok) return false; // never write a record the next load would call damaged
  try {
    store.setItem(key(wallet), text);
    return store.getItem(key(wallet)) === text;
  } catch {
    return false;
  }
}

export function readTaxSeen(store: Store, wallet: string): TaxSeen | null {
  try {
    const raw = store.getItem(taxKey(wallet));
    if (raw === null) return null;
    const v = JSON.parse(raw) as Record<string, unknown>;
    const k = big(v.totalKobo);
    // Only the ISO time the Tax page writes: the pages slice its date, so any other Date.parse-able text is refused (adversary d5).
    if (k === null || typeof v.asOf !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(v.asOf) || Number.isNaN(Date.parse(v.asOf))) return null;
    const through = typeof v.through === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v.through) && !Number.isNaN(Date.parse(v.through)) ? v.through : undefined;
    // The tax year the estimate is for, as the Tax page answered it: a record without one (written before Codex design R2)
    // cannot show which year it counts, so it is refused, never read as this year's.
    if (typeof v.taxYear !== "number" || !Number.isInteger(v.taxYear) || v.taxYear < 2000 || v.taxYear > 9999) return null;
    return { totalKobo: k, asOf: v.asOf, ...(through === undefined ? {} : { through }), taxYear: v.taxYear };
  } catch {
    return null;
  }
}

/**
 * Whether the saved estimate can stand behind Safe to spend now (Codex design R1 #1). Safe to spend is shown only with a
 * current one: "none" when there is no estimate this year, "outdated" when a payment arrived after it was made, or when
 * the payments read cannot show there was none since (its history starts after the estimate and is not whole). "After" means
 * after the newest ledger it read (`through`), not after the moment it was made (adversary d18).
 */
export type TaxBasis = { kind: "current"; seen: TaxSeen } | { kind: "none" } | { kind: "outdated"; seen: TaxSeen } | { kind: "unclassified"; what: Unclassified };

export function taxBasis(seen: TaxSeen | null, read: { payments: readonly { occurredAt: string }[]; coverageFrom: string; complete: boolean; unclassified?: Unclassified }): TaxBasis {
  // USDC in the split that is not a recorded payment: whether tax is owed on it cannot be told, and a fresh estimate would
  // refuse it, so no estimate stands, however recent (Codex design R2).
  if (read.unclassified) return { kind: "unclassified", what: read.unclassified };
  if (!seen) return { kind: "none" };
  // What it counted runs to `through`, not to when it was made (adversary d18); without it, nothing can be shown current.
  const at = seen.through === undefined ? NaN : Date.parse(seen.through);
  if (Number.isNaN(at)) return { kind: "outdated", seen };
  const from = Date.parse(read.coverageFrom);
  if (!read.complete && !(from <= at)) return { kind: "outdated", seen };
  return read.payments.some((p) => !(Date.parse(p.occurredAt) <= at)) ? { kind: "outdated", seen } : { kind: "current", seen };
}

/** What Safe to spend says while it waits for a current estimate, with the estimate's Lagos day when there is one. */
export function taxWaitText(b: Exclude<TaxBasis, { kind: "current" }>, day: (iso: string) => string): string {
  if (b.kind === "none") return "Safe to spend waits for a tax estimate, so tax money is never counted as yours to spend. Make one on the Tax page.";
  if (b.kind === "unclassified")
    return b.what.kind === "held"
      ? "Your split holds USDC that arrived without a recorded payment. Caracal cannot tell whether tax is owed on it, so Safe to spend waits, and a tax estimate cannot be made while it is there."
      : `USDC sent straight to your split was added to your pots${b.what.at ? ` on ${day(b.what.at)}` : ""}. Caracal cannot tell whether tax is owed on it, so Safe to spend waits, and a tax estimate cannot be made while that shows in the payments Caracal can read.`;
  return `Your tax estimate of ${day(b.seen.asOf)} may not count every payment since, so Safe to spend waits for a fresh one. Refresh it on the Tax page.`;
}

/** Forgets the saved estimate (a newer estimate was refused, or could not be kept): Safe to spend then waits for one. */
export function clearTaxSeen(store: Store, wallet: string): void {
  try {
    store.removeItem?.(taxKey(wallet));
  } catch {
    // storage blocked: nothing more can be done here
  }
}

/** Removes the estimate kept for Money. True only when it is gone: removed, or nothing readable left after a removal that
 *  went through. A record that cannot be read after a refused removal may read again later (Codex release R4). */
export function forgetTaxSeen(store: Store, wallet: string): boolean {
  let removed = false;
  try {
    store.removeItem?.(taxKey(wallet));
    removed = typeof store.removeItem === "function";
  } catch {
    // Checked below.
  }
  try {
    return store.getItem(taxKey(wallet)) === null || (removed && readTaxSeen(store, wallet) === null);
  } catch {
    return removed;
  }
}

/** Kept by the Tax page after an estimate, so Money can hold back tax still owed. False when it was not kept. */
export function writeTaxSeen(store: Store, wallet: string, seen: TaxSeen): boolean {
  const text = JSON.stringify({ totalKobo: seen.totalKobo.toString(), asOf: seen.asOf, ...(seen.through === undefined ? {} : { through: seen.through }), taxYear: seen.taxYear });
  try {
    store.setItem(taxKey(wallet), text);
    return store.getItem(taxKey(wallet)) === text;
  } catch {
    return false;
  }
}

/**
 * Shares for the goals once goal `i` has `s` percent. Every goal keeps at least 1% and they add up to 100 (what
 * readPlans requires, so a saved record always reads back; adversary d1): `s` is held to leave 1% for each other
 * goal, and the others share the rest in their old proportions, rounded by largest remainder.
 */
export function reshare(goals: Goal[], i: number, s: number): Goal[] {
  if (goals.length === 1) return [{ ...goals[0]!, share: 100 }];
  const others = goals.map((g, k) => ({ g, k })).filter((x) => x.k !== i);
  const mine = Math.min(Math.max(1, Math.round(s)), 100 - others.length);
  // A save that leaves this goal's share as it is (a rename, a new target) leaves every share as it is (adversary d3).
  if (goals[i] && mine === goals[i]!.share && goals.every((g) => Number.isInteger(g.share) && g.share >= 1) && goals.reduce((a, g) => a + g.share, 0) === 100) return goals.map((g) => ({ ...g }));
  const extra = 100 - mine - others.length; // after each other goal's 1%
  const weights = others.map((x) => Math.max(0, x.g.share));
  const total = weights.reduce((a, w) => a + w, 0);
  const raw = weights.map((w) => (total > 0 ? (extra * w) / total : extra / others.length));
  const got = raw.map(Math.floor);
  let left = extra - got.reduce((a, v) => a + v, 0);
  raw
    .map((v, n) => ({ n, r: v - Math.floor(v) }))
    .sort((x, y) => y.r - x.r || x.n - y.n)
    .forEach(({ n }) => {
      if (left > 0) {
        got[n]! += 1;
        left -= 1;
      }
    });
  const next = goals.map((g) => ({ ...g }));
  next[i]!.share = mine;
  others.forEach((x, n) => (next[x.k]!.share = 1 + got[n]!));
  return next;
}

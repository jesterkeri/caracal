// What the pages show, worked out from the payments the split contract recorded (lib/money/earnings.ts) and the
// person's labels. Months and days are Lagos calendar ones, as the tax estimate uses.

import type { EarningPayment } from "./earnings";
import { divRound, unitsToKobo } from "./math";
import { unitsOf } from "./format";
import type { Kind, Source } from "./plans";

const LAGOS_OFFSET_MS = 3_600_000;
/** Today's Lagos calendar day, YYYY-MM-DD. */
export const lagosToday = (now = new Date()) => new Date(now.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
/** The Lagos calendar day of an instant, YYYY-MM-DD. */
export const lagosDayOf = (iso: string) => new Date(Date.parse(iso) + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
/**
 * Whether a payment history read from the instant `from` holds every payment from the start of Lagos day `day` on.
 * Codex design R1 #3: the instant itself, not its UTC date, so a history starting at 10:00 on the 1st does not count
 * as the whole month. An unreadable instant holds nothing.
 */
export const readsWholeFrom = (from: string, day: string) => Date.parse(from) <= Date.parse(`${day}T00:00:00+01:00`);

/**
 * How much of month `key` ("YYYY-MM") a history read from the instant `from` holds: "whole" (read from its first Lagos
 * day on, or the history is complete), "part" (the reading starts inside it), or "none" (it ended before the reading
 * starts, so its payments are unknown, not 0) (adversary d31: the month charts said "Jan 0.00" for months they could not see).
 */
export function monthRead(key: string, complete: boolean, from: string): "whole" | "part" | "none" {
  if (complete || readsWholeFrom(from, `${key}-01`)) return "whole";
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7));
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return Date.parse(from) < Date.parse(`${next}-01T00:00:00+01:00`) ? "part" : "none";
}

export type Pay = EarningPayment & { units: bigint; goalUnits: bigint; taxUnits: bigint; /** null when no CBN rate could be read for it */ kobo: bigint | null };

export function paysOf(list: EarningPayment[]): Pay[] {
  return list
    .map((p) => {
      const units = unitsOf(p.amount) ?? BigInt(0);
      return { ...p, units, goalUnits: unitsOf(p.goal) ?? BigInt(0), taxUnits: unitsOf(p.tax) ?? BigInt(0), kobo: p.rate ? unitsToKobo(units, p.rate.rate) : null };
    })
    .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1 : 0));
}

const ZERO = BigInt(0);
const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, ZERO);
/** "YYYY-MM" of a day. */
export const monthKey = (day: string) => day.slice(0, 7);
/** The month `k` months before the month of `day`, as "YYYY-MM". */
export function monthBack(day: string, k: number): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7)) - 1 - k;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}`;
}

export type Month = { key: string; units: bigint; payments: number };

/**
 * In `today`'s year up to this month: every year figure (USDC, naira, by payer, Home) counts the same payments as the
 * month chart, also when a payment's day is ahead of this device's clock (adversary d6).
 */
export const inYearSoFar = (p: Pay, today: string) => p.date.slice(0, 4) === today.slice(0, 4) && monthKey(p.date) <= monthKey(today);

/** Every month of `today`'s year up to this month, with what arrived in each. */
export function yearMonths(pays: Pay[], today: string): Month[] {
  const n = Number(today.slice(5, 7));
  return Array.from({ length: n }, (_, i) => {
    const key = `${today.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`;
    const ps = pays.filter((p) => monthKey(p.date) === key);
    return { key, units: sum(ps.map((p) => p.units)), payments: ps.length };
  });
}

/** The last `n` months up to this one. */
export function lastMonths(pays: Pay[], today: string, n: number): Month[] {
  return Array.from({ length: n }, (_, i) => {
    const key = monthBack(today, n - 1 - i);
    const ps = pays.filter((p) => monthKey(p.date) === key);
    return { key, units: sum(ps.map((p) => p.units)), payments: ps.length };
  });
}

export type Payer = {
  from: string;
  kind: Kind;
  ended: boolean;
  /** Smallest units received in `today`'s year. */
  yearUnits: bigint;
  /** By "YYYY-MM". */
  byMonth: Map<string, bigint>;
  /** Average of the months it paid in among the last 4. */
  typical: bigint;
  /** The Lagos day of the month it usually pays by (its latest payment's day). */
  day: number;
  lastMonth: string | null;
};

/** Payments grouped by who sent them. A payer with no label yet is counted as a project (one-off), never as regular income. */
export function payersOf(pays: Pay[], sources: Record<string, Source>, today: string): Payer[] {
  const last4 = [0, 1, 2, 3].map((k) => monthBack(today, k));
  const by = new Map<string, Pay[]>();
  for (const p of pays) by.set(p.from, [...(by.get(p.from) ?? []), p]);
  return [...by.entries()].map(([from, ps]) => {
    const byMonth = new Map<string, bigint>();
    for (const p of ps) byMonth.set(monthKey(p.date), (byMonth.get(monthKey(p.date)) ?? ZERO) + p.units);
    const paid4 = last4.map((k) => byMonth.get(k) ?? ZERO).filter((v) => v > ZERO);
    const typical = paid4.length ? divRound(sum(paid4), BigInt(paid4.length)) : ZERO; // half up (adversary d37)
    const latest = ps[0]!;
    return {
      from,
      kind: sources[from]?.kind ?? "project",
      ended: !!sources[from]?.ended,
      yearUnits: sum(ps.filter((p) => inYearSoFar(p, today)).map((p) => p.units)),
      byMonth,
      typical,
      day: Number(latest.date.slice(8, 10)),
      lastMonth: monthKey(latest.date),
    };
  });
}

/** Regular income a month: the typical month of every regular payer not marked as ended, leaving one out if asked. */
export const regularMonthly = (payers: Payer[], skip?: string) => sum(payers.filter((p) => p.kind === "regular" && !p.ended && p.from !== skip).map((p) => p.typical));

/** The Goal pot's arrivals in `today`'s month. */
export const goalThisMonth = (pays: Pay[], today: string) => sum(pays.filter((p) => monthKey(p.date) === monthKey(today)).map((p) => p.goalUnits));

/**
 * Naira for the year, each payment at its CBN rate, and how many could not be valued: `unread` of them because CBN's
 * list could not be read, the rest because the list read holds no rate within 10 days before them (adversary d29).
 */
export function yearKobo(pays: Pay[], today: string): { kobo: bigint; unvalued: number; unread: number; unclear: number } {
  const ps = pays.filter((p) => inYearSoFar(p, today));
  const none = ps.filter((p) => p.kobo === null);
  return { kobo: sum(ps.map((p) => p.kobo ?? ZERO)), unvalued: none.length, unread: none.filter((p) => p.rateUnread).length, unclear: none.filter((p) => !p.rateUnread && p.rateUnclear).length };
}

/** Two letters for a payer's icon from its address: the first two after the type letter. */
export const payerInitials = (from: string) => from.slice(1, 3);

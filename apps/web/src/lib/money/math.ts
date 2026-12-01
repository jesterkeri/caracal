// The Money page's arithmetic. Safe to spend drives a real decision (how much of the Spend pot to use), so it is
// worked out in exact integers: USDC in its smallest unit (7 decimals) and naira in kobo, with a CBN rate given as
// CBN wrote it (up to 6 decimals). Each conversion rounds half up to the kobo, once.

export const UNITS_PER_USDC = BigInt(10_000_000);
const ZERO = BigInt(0);
const RATE_DP = 6;
const RATE_SCALE = BigInt(10) ** BigInt(RATE_DP);

/** A plain decimal (digits, at most `dp` after a point) as an integer scaled by 10^dp, or null. */
export function scaled(text: string, dp: number): bigint | null {
  const t = text.trim();
  const m = new RegExp(`^(\\d{1,15})(?:\\.(\\d{1,${dp}}))?$`).exec(t);
  if (!m) return null;
  return BigInt(m[1]!) * BigInt(10) ** BigInt(dp) + BigInt((m[2] ?? "").padEnd(dp, "0") || "0");
}

/** n / d rounded half up (half away from zero). */
export const divRound = (n: bigint, d: bigint): bigint => (n >= ZERO ? (n * BigInt(2) + d) / (d * BigInt(2)) : -((-n * BigInt(2) + d) / (d * BigInt(2))));
const max0 = (n: bigint) => (n > ZERO ? n : ZERO);

/** USDC smallest units to kobo at a CBN rate (naira per US dollar, as text). Null when the rate cannot be read. */
export function unitsToKobo(units: bigint, rate: string): bigint | null {
  const r = scaled(rate, RATE_DP);
  if (r === null || r === ZERO) return null;
  // units / 1e7 USDC * r / 1e6 naira * 100 kobo
  return divRound(units * r * BigInt(100), UNITS_PER_USDC * RATE_SCALE);
}

/** Kobo to USDC smallest units at a rate, for showing a naira amount in USDC. */
export function koboToUnits(kobo: bigint, rate: string): bigint | null {
  const r = scaled(rate, RATE_DP);
  if (r === null || r === ZERO) return null;
  return divRound(kobo * UNITS_PER_USDC * RATE_SCALE, r * BigInt(100));
}

/**
 * The held-back rows of a Safe to spend receipt (Bills, Subscriptions, Your goals, Tax) in exact USDC, and which keep their own
 * cents. One definition for Home's How it adds up and Money's Spending receipt, so the two never put a cent on different rows
 * (adversary p19). Subscriptions are exact for dollar ones (adversary d17), naira ones converted at the rate; goals are kept in
 * USDC already. Subscriptions and goals keep their cents: their own lines show them in USDC.
 */
export function heldRowsUnits(s: { billsKobo: bigint; goalGapUnits: bigint; taxGapKobo: bigint }, subs: Sub[], rate: string): (bigint | null)[] {
  const per = (x: Sub) => monthlyOf(x.amount, x.every === "year" ? 12 : 1);
  const usd = subs.filter((x) => x.cur === "usd").reduce((a, x) => a + per(x), ZERO);
  const ngn = subs.filter((x) => x.cur === "ngn").reduce((a, x) => a + per(x), ZERO);
  const ngnUnits = ngn === ZERO ? ZERO : koboToUnits(ngn, rate);
  return [koboToUnits(s.billsKobo, rate), ngnUnits === null ? null : usd + ngnUnits, s.goalGapUnits, koboToUnits(s.taxGapKobo, rate)];
}
export const HELD_KEEP = [false, true, true, false];

/**
 * A Safe to spend receipt in USDC, every figure to the cent, adding up: Spend pot less the held-back rows is Safe to spend
 * (adversary p10, p11). `rows` are each row's exact USDC (smallest units), in the order shown, zero for a row not shown.
 * Each row starts at its own value rounded half up (as unitsText shows it); when those do not add up, the cent goes to
 * the row nearest to rounding the other way. A row in `keep` (one whose own line already shows its USDC, such as the
 * goals' "3.33 USDC still to save") is never changed, so it agrees with that line (adversary d17); when only kept rows
 * are left, the receipt is shown as rounded and `foots` is false, so the page can say each amount is rounded on its own;
 * `moved` says a row took a cent, so the page can say why that row may differ by a cent from the same amount elsewhere (adversary p18). When more is held back
 * than the pot holds (Safe to spend is zero), the rows are their own values, as the naira rows are. Null when the rate
 * cannot convert or a row has no USDC value.
 */
export function receiptUnits(spendUnits: bigint, safe: { spendKobo: bigint; safeKobo: bigint; heldKobo: bigint }, rows: (bigint | null)[], rate: string, keep: boolean[] = []): { pot: bigint; rows: bigint[]; safe: bigint; held: bigint; foots: boolean; moved: boolean } | null {
  const CENT = UNITS_PER_USDC / BigInt(100);
  const safeUnits = safeUnitsOf(spendUnits, safe, rate);
  if (safeUnits === null || rows.some((u) => u === null)) return null;
  const exact = rows as bigint[];
  const own = exact.map((u) => divRound(u, CENT));
  const cents = [...own];
  const potC = divRound(spendUnits, CENT);
  const safeC = divRound(safeUnits, CENT);
  if (safe.heldKobo <= safe.spendKobo) {
    let gap = potC - safeC - cents.reduce((a, c) => a + c, ZERO);
    while (gap !== ZERO) {
      const up = gap > ZERO;
      // How far each shown row is below its exact value (positive: rounded down); a row not shown is never changed.
      let pick = -1;
      for (let i = 0; i < exact.length; i++) {
        if (exact[i] === ZERO || keep[i] || (!up && cents[i] === ZERO)) continue;
        const under = exact[i]! - cents[i]! * CENT;
        if (pick < 0 || (up ? under > exact[pick]! - cents[pick]! * CENT : under < exact[pick]! - cents[pick]! * CENT)) pick = i;
      }
      if (pick < 0) break;
      cents[pick] = cents[pick]! + (up ? BigInt(1) : BigInt(-1));
      gap += up ? BigInt(-1) : BigInt(1);
    }
  }
  const held = cents.reduce((a, c) => a + c, ZERO);
  return { pot: potC * CENT, rows: cents.map((c) => c * CENT), safe: safeC * CENT, held: held * CENT, foots: potC - held === safeC, moved: cents.some((c, i) => c !== own[i]) };
}

export type Every = "month" | "quarter" | "year";
export const EVERY_MONTHS: Record<Every, number> = { month: 1, quarter: 3, year: 12 };

export type Bill = { id: string; name: string; /** naira, kobo */ kobo: bigint; every: Every; /** YYYY-MM-DD */ due: string };
export type Sub = { id: string; name: string; cur: "usd" | "ngn"; /** kobo for naira, smallest USDC units for dollars */ amount: bigint; every: "month" | "year"; renew: string };
export type Goal = { id: string; name: string; /** USDC smallest units */ target: bigint; /** YYYY-MM-DD */ by: string; /** percent of the Goal pot, 1 to 100 */ share: number };

/** A bill's share of one month, in kobo. */
export const billMonthly = (b: Bill): bigint => divRound(b.kobo, BigInt(EVERY_MONTHS[b.every]));

/** A subscription's share of one month in kobo, a dollar one at `rate`. Null when the rate cannot be read. */
export function subMonthlyKobo(s: Sub, rate: string): bigint | null {
  const per = BigInt(s.every === "year" ? 12 : 1);
  if (s.cur === "ngn") return divRound(s.amount, per);
  const r = scaled(rate, RATE_DP);
  if (r === null || r === ZERO) return null;
  // One rounding for the conversion and the month's share together.
  return divRound(s.amount * r * BigInt(100), UNITS_PER_USDC * RATE_SCALE * per);
}

/** An amount's share of one month, paid every `months` months, rounded half up (the same rounding Safe to spend uses). */
export const monthlyOf = (amount: bigint, months: number): bigint => divRound(amount, BigInt(months));

/** Whole months from the Lagos day `today` to the month of `by`, at least 1 (a goal due this month needs it all now). */
export function monthsLeft(today: string, by: string): number {
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  const [by_, bm] = by.split("-").map(Number) as [number, number];
  return Math.max(1, (by_ - ty) * 12 + (bm - tm));
}

/** A goal's part of an amount in the Goal pot, by its share. */
export const shareOf = (units: bigint, share: number): bigint => divRound(units * BigInt(Math.round(share)), BigInt(100));

/** What a goal still needs each month: what is left to its target, over the months left. */
export function goalQuota(g: Goal, goalPotUnits: bigint, today: string): bigint {
  return max0(divRound(max0(g.target - shareOf(goalPotUnits, g.share)), BigInt(monthsLeft(today, g.by))));
}

/**
 * A goal's month, the one figure Safe to spend, the Savings tab and the goal sheet all use (adversary d10, d11).
 * This month's Goal arrivals count toward this month's need once, and only while they are still in the pot: money moved
 * out lowers what the goal has, so the need is spread again over the months left (as the Move sheet says). `kept` is
 * this month's arrivals still in the pot (at most the pot), `quota` the monthly need worked from the pot without them
 * (the pot as the month began, less anything moved out), `saved` this goal's share of `kept`, `short` what is still
 * needed this month.
 */
export function goalMonth(g: Goal, goalPotUnits: bigint, monthUnits: bigint, today: string): { quota: bigint; saved: bigint; short: bigint } {
  const pot = max0(goalPotUnits);
  const kept = max0(monthUnits) < pot ? max0(monthUnits) : pot;
  const quota = goalQuota(g, pot - kept, today);
  const saved = shareOf(kept, g.share);
  return { quota, saved, short: max0(quota - saved) };
}

/**
 * Safe to spend in USDC: the Spend pot less what is held back, converted. Worked from the pot's own units, so with
 * nothing held back it is exactly the pot, never a cent off from converting kobo back (adversary d6).
 */
export function safeUnitsOf(spendUnits: bigint, safe: { spendKobo: bigint; safeKobo: bigint }, rate: string): bigint | null {
  const held = koboToUnits(safe.spendKobo - safe.safeKobo, rate);
  return held === null ? null : max0(spendUnits - held);
}

export type SafeInput = {
  spendUnits: bigint;
  goalPotUnits: bigint;
  taxPotUnits: bigint;
  /** The goal pot's arrivals this Lagos month, smallest units. */
  goalThisMonthUnits: bigint;
  goals: Goal[];
  bills: Bill[];
  subs: Sub[];
  /** The last tax estimate's total for the year, in kobo. */
  taxEstimateKobo: bigint;
  rate: string;
  today: string;
};

export type SafeResult = {
  spendKobo: bigint;
  billsKobo: bigint;
  subsKobo: bigint;
  /** Smallest USDC units the goals still need this month. */
  goalGapUnits: bigint;
  goalGapKobo: bigint;
  taxPotKobo: bigint;
  taxGapKobo: bigint;
  heldKobo: bigint;
  safeKobo: bigint;
};

/** Safe to spend: the Spend pot, less this month's share of bills and subscriptions, what goals still need this month, and tax still owed beyond the Tax pot. Null when the rate cannot be read. */
export function safeToSpend(x: SafeInput): SafeResult | null {
  const spendKobo = unitsToKobo(x.spendUnits, x.rate);
  const taxPotKobo = unitsToKobo(x.taxPotUnits, x.rate);
  if (spendKobo === null || taxPotKobo === null) return null;
  const billsKobo = x.bills.reduce((a, b) => a + billMonthly(b), ZERO);
  let subsKobo = ZERO;
  for (const s of x.subs) {
    const k = subMonthlyKobo(s, x.rate);
    if (k === null) return null;
    subsKobo += k;
  }
  // Each goal's need this month: this month's arrivals counted once, and only while still in the pot (goalMonth).
  const goalGapUnits = x.goals.reduce((a, g) => a + goalMonth(g, x.goalPotUnits, x.goalThisMonthUnits, x.today).short, ZERO);
  const goalGapKobo = unitsToKobo(goalGapUnits, x.rate)!;
  const taxGapKobo = max0(x.taxEstimateKobo - taxPotKobo);
  const heldKobo = billsKobo + subsKobo + goalGapKobo + taxGapKobo;
  return { spendKobo, billsKobo, subsKobo, goalGapUnits, goalGapKobo, taxPotKobo, taxGapKobo, heldKobo, safeKobo: max0(spendKobo - heldKobo) };
}

/** Days from the Lagos day `today` to `day` (both YYYY-MM-DD). */
export const daysBetween = (today: string, day: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

/** The next date on or after `today` that a bill or subscription falls due, stepping its date forward by its period. */
export function nextDue(today: string, first: string, months: number): string {
  const [y0, m0, d] = first.split("-").map(Number) as [number, number, number];
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  const at = (k: number) => {
    const mm = m0 - 1 + k * months;
    const y = y0 + Math.floor(mm / 12);
    const m = (mm % 12) + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
  };
  // Worked out, not stepped, so a first date long ago is still right (adversary d1): the last step in or before
  // today's month, or the one after it when that day has passed.
  const k = Math.max(0, Math.floor(((ty - y0) * 12 + (tm - m0)) / months));
  const due = at(k);
  return due < today ? at(k + 1) : due;
}

/** "Reach it by" choices: the next three half-year ends at least three months away (the design's 30 Jun / 31 Dec). */
export function goalDates(today: string): string[] {
  const out: string[] = [];
  let y = Number(today.slice(0, 4));
  let h = Number(today.slice(5, 7)) <= 6 ? 0 : 1;
  while (out.length < 3) {
    const d = h === 0 ? `${y}-06-30` : `${y}-12-31`;
    if (monthsLeft(today, d) >= 3 && d > today) out.push(d);
    if (h === 1) y += 1;
    h = 1 - h;
  }
  return out;
}

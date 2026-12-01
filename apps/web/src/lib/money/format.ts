// Number text for the Money page: two decimals, grouped in threes, as the design shows (Intl en-NG).

import { UNITS_PER_USDC } from "./math";

const fmt = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A bigint scaled by 10^dp, rounded half up to 2 decimals and grouped: "1,234.57". Exact, never through a float. */
function grouped(n: bigint, dp: number): string {
  const neg = n < BigInt(0);
  let a = neg ? -n : n;
  if (dp > 2) {
    const d = BigInt(10) ** BigInt(dp - 2);
    a = (a * BigInt(2) + d) / (d * BigInt(2));
  }
  const s = a.toString().padStart(3, "0");
  const whole = s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${whole}.${s.slice(-2)}`;
}

/** Kobo as naira digits, without the sign: "1,234.50". */
export const koboText = (kobo: bigint) => grouped(kobo, 2);
/** Smallest USDC units as "12.30". */
export const unitsText = (units: bigint) => grouped(units, 7);
/** Smallest USDC units as "12.30 USDC". */
/**
 * A CBN rate as CBN wrote it ("1387.8883" reads "1,387.8883"), with at least two decimals: the rate the naira beside it
 * was worked out at, never one rounded to the kobo (adversary d28).
 */
export function rateText(rate: string): string {
  const [i = "0", d = ""] = rate.split(".");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${d.replace(/0+$/, "").padEnd(2, "0")}`;
}

export const usdcText = (units: bigint) => `${unitsText(units)} USDC`;

/** unitsPlain with at least two decimals ("190.50", "12.3456789", "100.00"): the same exact value, written as the app writes USDC. */
export const unitsPlain2 = (units: bigint): string => unitsPlain(units).replace(/^(-?\d+)$/, "$1.00").replace(/^(-?\d+\.\d)$/, "$10");
/** A plain number with two decimals, for amounts that are already only for display (chart labels). */
export const num2 = (v: number) => fmt.format(v);

/** USDC decimal text ("12.3000000") to smallest units, or null. */
export function unitsOf(text: string): bigint | null {
  const m = /^(\d{1,15})(?:\.(\d{1,7}))?$/.exec(text.trim());
  if (!m) return null;
  return BigInt(m[1]!) * UNITS_PER_USDC + BigInt((m[2] ?? "").padEnd(7, "0") || "0");
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (i: number) => MONTHS[i]!;
/** "2026-11-18" as "18 Nov". */
export const shortDay = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]!.slice(0, 3)}`;

/** Why there is no rate for today: CBN's list holds a day with no single readable rate, or none was read (adversary d35). */
export const noRateText = (unclear?: string) =>
  unclear
    ? `CBN's rate list has no single readable rate for ${shortDay(unclear)}, so naira amounts cannot be worked out.`
    : "No CBN rate could be read for the last 10 days, so naira amounts cannot be worked out.";
/** "2027-06-30" as "30 Jun 2027". */
export const longDay = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;
export const ordinal = (n: number) => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");

/**
 * Smallest USDC units as exact plain decimal text, every digit kept and no grouping: "12.3456789", "12.5", "100".
 * For what is typed or handed over (an input's value, the /split link), never rounded (adversary d1).
 */
export function unitsPlain(units: bigint): string {
  const neg = units < BigInt(0);
  const a = neg ? -units : units;
  const whole = (a / UNITS_PER_USDC).toString();
  const frac = (a % UNITS_PER_USDC).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

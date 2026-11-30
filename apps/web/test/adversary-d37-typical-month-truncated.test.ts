// Adversary d37: a payer's "typical month" is the average of the months it paid in, and it feeds "a month from regular
// clients" on the Earnings tab. The standing rule is exact bigint math with half-up rounding once, but payersOf divides
// with bigint `/`, which truncates, so the average is rounded DOWN first and the naira figure is then rounded again.
// Real: lib/money/derive.ts (payersOf, regularMonthly) and lib/money/math.ts (unitsToKobo, divRound). Nothing is faked.
import { describe, expect, it } from "vitest";
import { payersOf, regularMonthly, type Pay } from "../src/lib/money/derive";
import { UNITS_PER_USDC, divRound, scaled, unitsToKobo } from "../src/lib/money/math";

const PAYER = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const TODAY = "2026-11-30";
const RATE = "1500";

/** A payment of `units` smallest USDC units on `date`, only the fields payersOf reads. */
const pay = (date: string, units: bigint, i: number): Pay =>
  ({ id: `p${i}`, date, occurredAt: `${date}T10:00:00Z`, from: PAYER, units, goalUnits: BigInt(0), taxUnits: BigInt(0), kobo: null }) as unknown as Pay;

/** Payments newest first, as paysOf sorts them (payersOf takes the first as the latest). */
const regular = (...units: bigint[]) => {
  const pays = units.map((u, i) => pay(i === 0 ? "2026-11-10" : "2026-10-10", u, i));
  return payersOf(pays, { [PAYER]: { kind: "regular" } }, TODAY);
};

describe("a payer's typical month is the half-up average of the months it paid in", () => {
  it("control: two months of equal payments average to exactly that payment", () => {
    const [p] = regular(BigInt(1_000_000_000), BigInt(1_000_000_000));
    expect(p!.typical).toBe(BigInt(1_000_000_000));
  });

  it("two months of 33 and 34 smallest units average to 33.5, which rounds half up to 34", () => {
    const [p] = regular(BigInt(33), BigInt(34));
    expect(p!.typical).toBe(divRound(BigInt(33 + 34), BigInt(2)));
  });

  it("the naira shown for regular clients is the exact average's kobo, rounded once", () => {
    const payers = regular(BigInt(33), BigInt(34));
    // Exact: (33 + 34) / 2 units at 1500 naira a dollar, one half-up rounding to the kobo.
    const exact = divRound(BigInt(33 + 34) * scaled(RATE, 6)! * BigInt(100), BigInt(2) * UNITS_PER_USDC * BigInt(1_000_000));
    expect(exact).toBe(BigInt(1)); // 0.5025 kobo
    expect(unitsToKobo(regularMonthly(payers), RATE)).toBe(exact);
  });
});

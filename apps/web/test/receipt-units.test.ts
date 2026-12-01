// receiptUnits (lib/money/math.ts): a Safe to spend receipt in USDC adds up to the cent, keeps kept rows as their own lines
// show them, and moves no row more than needed. Seeded pseudo-random receipts, no fixtures from a real account.
import { describe, expect, it } from "vitest";
import { divRound, koboToUnits, receiptUnits, safeUnitsOf, UNITS_PER_USDC } from "../src/lib/money/math";

const CENT = UNITS_PER_USDC / BigInt(100);
const Z = BigInt(0);
let seed = 7;
const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
const RATES = ["1500.00", "1418.2606", "1347.7983", "1392.2481", "1387.8883"];

describe("receiptUnits", () => {
  it("Spend pot less the held-back rows is Safe to spend, every figure to the cent, over 3,000 receipts", () => {
    for (let t = 0; t < 3000; t++) {
      const rate = RATES[rnd(RATES.length)]!;
      const spendUnits = BigInt(rnd(5_000_000)) * BigInt(1000) + BigInt(rnd(1000));
      const kobo = [0, 1, 2, 3].map(() => (rnd(3) === 0 ? Z : BigInt(rnd(2_000_000))));
      const spendKobo = divRound(spendUnits * BigInt(Math.round(Number(rate) * 10000)) * BigInt(100), UNITS_PER_USDC * BigInt(10000));
      const heldKobo = kobo.reduce((a, k) => a + k, Z);
      const safe = { spendKobo, heldKobo, safeKobo: spendKobo > heldKobo ? spendKobo - heldKobo : Z };
      const rows = kobo.map((k) => koboToUnits(k, rate));
      const keep = [false, false, true, false];
      const rc = receiptUnits(spendUnits, safe, rows, rate, keep)!;
      expect(rc).not.toBeNull();
      // Every figure is whole cents; the pot and Safe to spend are the figures shown elsewhere (unitsText rounds half up).
      for (const u of [rc.pot, rc.safe, ...rc.rows]) expect(u % CENT).toBe(Z);
      expect(rc.pot).toBe(divRound(spendUnits, CENT) * CENT);
      expect(rc.safe).toBe(divRound(safeUnitsOf(spendUnits, safe, rate)!, CENT) * CENT);
      // A kept row, and a row not shown, are never moved.
      expect(rc.rows[2]).toBe(divRound(rows[2]!, CENT) * CENT);
      rows.forEach((u, i) => u === Z && expect(rc.rows[i]).toBe(Z));
      const adjustable = rows.some((u, i) => u !== Z && !keep[i]);
      if (heldKobo <= spendKobo && adjustable) expect(rc.pot - rc.rows.reduce((a, u) => a + u, Z)).toBe(rc.safe);
      // foots says exactly whether it adds up, so the page can say when it does not (only kept rows held back).
      expect(rc.foots).toBe(rc.pot - rc.rows.reduce((a, u) => a + u, Z) === rc.safe);
      // No row moves more than two cents from its exact value.
      rows.forEach((u, i) => expect(rc.rows[i]! - u! <= BigInt(2) * CENT && u! - rc.rows[i]! <= BigInt(2) * CENT).toBe(true));
    }
  });

  it("is null when the rate cannot convert", () => {
    expect(receiptUnits(BigInt(1), { spendKobo: Z, heldKobo: Z, safeKobo: Z }, [Z], "0")).toBeNull();
  });
});

// A goal's need this month counts this month's Goal arrivals once (adversary d3, d7 and d10 suspicion, fixed with d10).
// One month left, a 100 USDC goal, an empty pot when the month began and 40 USDC arrived this month: 60 is still needed
// this month, so Safe to spend holds back 60, not 20. Also: an answer kept before d10 (hashed without Unicode
// normalisation, in whichever spelling it was typed) still matches in either spelling.
import { describe, expect, it } from "vitest";
import { safeToSpend, type Goal } from "../src/lib/money/math";
import { answersMatch, type Question } from "../src/lib/money/questions";

const usdc = (n: number) => BigInt(n) * BigInt(10_000_000);
const RATE = "1500.00";
const TODAY = "2026-11-30";
const goal: Goal = { id: "g1", name: "Rent", target: usdc(100), by: "2026-12-31", share: 100 };
const run = (pot: number, month: number) =>
  safeToSpend({ spendUnits: usdc(500), goalPotUnits: usdc(pot), taxPotUnits: BigInt(0), goalThisMonthUnits: usdc(month), goals: [goal], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY })!;

describe("a goal's monthly need counts this month's arrivals once", () => {
  it("control: nothing arrived this month, an empty pot needs the whole target", () => {
    expect(run(0, 0).goalGapUnits).toBe(usdc(100));
  });

  it("40 arrived this month into an empty pot: 60 is held back, not 20", () => {
    expect(run(40, 40).goalGapUnits).toBe(usdc(60));
  });

  it("40 already there when the month began, 40 arrived since: 20 is held back", () => {
    expect(run(80, 40).goalGapUnits).toBe(usdc(20));
  });

  // Corrected with d11: this test first pinned 60 here, crediting arrivals that had left the pot. 30 of the 40 were
  // moved out and the pot holds 10, so the goal still needs 90 this month.
  it("this month's arrivals larger than the pot (some moved out): only what is still in the pot counts, 90 is held back", () => {
    expect(run(10, 40).goalGapUnits).toBe(usdc(90));
  });
});

async function legacy(answer: string): Promise<Question> {
  const salt = "0123456789abcdef0123456789abcdef";
  const text = `${salt}:${answer.trim().toLowerCase().replace(/\s+/g, " ")}`;
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return { q: "City your mother was born in", salt, hash: [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("") };
}

describe("answers kept before Unicode normalisation still match", () => {
  const PRE = "Ìbàdàn";
  const DE = "Ìbàdàn";
  it("kept precomposed, typed either way", async () => {
    const q = await legacy(PRE);
    expect(await answersMatch([q], [PRE])).toBe(true);
    expect(await answersMatch([q], [DE])).toBe(true);
  });
  it("kept decomposed, typed either way", async () => {
    const q = await legacy(DE);
    expect(await answersMatch([q], [DE])).toBe(true);
    expect(await answersMatch([q], [PRE])).toBe(true);
  });
  it("control: a wrong answer still fails", async () => {
    expect(await answersMatch([await legacy(PRE)], ["Lagos"])).toBe(false);
  });
});

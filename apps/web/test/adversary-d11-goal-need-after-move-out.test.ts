// Adversary d11 (1): money moved out of the Goal pot still counts as saved toward the goal's need this month.
// One month left, a 100 USDC goal, 40 USDC arrived into the Goal pot this month, and then all 40 was moved to Spend (what
// the Move to Spend sheet is for). The Goal pot is now empty, so the goal needs the whole 100 this month; Safe to spend
// holds back only 60 (target less this month's ARRIVALS), so it reads 40 USDC too high, and the Move sheet, asked about
// that move, says "all of the amount you move. Your Goal pot still covers <goal>" while the pot would hold nothing.
//
// Promises: lib/money/math.ts header of goalQuota ("what is left to its target, over the months left") and of
// safeToSpend ("what goals still need this month"); "a goal due this month needs it all now" (monthsLeft); task goal 1
// (a figure on screen is wrong: Safe to spend, what is held back and why); decisions row d10 worked the need from the pot
// as the month began and took this month's arrivals off "once", but never asks whether those arrivals are still in the pot.
// Note: money-goal-month-once.test.ts pins run(10, 40) = 60 ("some moved out"); this test asserts the need of a pot that
// holds less than this month's arrivals is the target less what the pot holds, so that older assertion is the same defect.
//
// Real: lib/money/math safeToSpend, MoveForm (through MoneySheets and the d1 harness). Faked: React's useState, the store.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { safeToSpend, type Goal } from "../src/lib/money/math";
import type { Plans } from "../src/lib/money/plans";
import { componentNamed, find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD11MOVEDOUTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-30";
const RATE = "1500.00";
const usdc = (n: number) => BigInt(n) * BigInt(10_000_000);
const goal: Goal = { id: "g1", name: "Laptop", target: usdc(100), by: "2026-12-31", share: 100 };

const run = (spend: number, pot: number, thisMonth: number) =>
  safeToSpend({ spendUnits: usdc(spend), goalPotUnits: usdc(pot), taxPotUnits: BigInt(0), goalThisMonthUnits: usdc(thisMonth), goals: [goal], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY })!;

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

describe("adversary d11: a goal's need this month, after money left the Goal pot", () => {
  it("control: 40 arrived this month and is still in the pot, so 60 is still needed", () => {
    expect(run(500, 40, 40).goalGapUnits).toBe(usdc(60));
  });

  it("control: nothing in the pot and nothing arrived, so the whole 100 is needed", () => {
    expect(run(500, 0, 0).goalGapUnits).toBe(usdc(100));
  });

  it("the 40 that arrived was moved to Spend and the pot is empty: the goal needs the whole 100, not 60", () => {
    const s = run(540, 0, 40);
    expect(s.goalGapUnits).toBe(usdc(100));
    // Held back: the 100 USDC the goal needs, at N1,500 a dollar N150,000, which is 15,000,000 kobo (not 60 USDC's 9,000,000).
    expect(s.heldKobo).toBe(BigInt(15_000_000));
  });

  it("the Move sheet does not say the Goal pot still covers the goal when the move empties the pot", () => {
    const plans: Plans = { goals: [goal], gi: 0, bills: [], subs: [], sources: {} };
    const SPEND = 500;
    const POT = 40;
    const sheets = MoneySheets({
      open: { kind: "move" },
      onClose: () => {},
      plans,
      wallet: WALLET,
      today: TODAY,
      rate: { rate: RATE, day: TODAY },
      savePlans: () => true,
      toast: () => {},
      goalThisMonthUnits: usdc(40), goalPotUnits: usdc(POT),
      safeNow: run(SPEND, POT, 40).safeKobo,
      // The page's own safeAfterMove: the same Safe to spend with the moved amount in Spend and out of the pot.
      safeAfterMove: (v) => safeToSpend({ spendUnits: usdc(SPEND) + v, goalPotUnits: usdc(POT) - v, taxPotUnits: BigInt(0), goalThisMonthUnits: usdc(40), goals: [goal], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY })!.safeKobo,
    });
    const el = componentNamed(sheets, "MoveForm")!;
    const render = mount(el.type as (p: unknown) => unknown, el.props);
    // The sheet opens with the whole pot (40) typed in: this is a move of everything.
    const p = find(render(), (e) => e.type === "p" && text(e).includes("Safe to spend goes up by about"))!;
    expect(text(p)).not.toContain("still covers");
  });
});

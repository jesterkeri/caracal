// Adversary d1 (5): two states the Money page's own sheets can reach that its own reader then refuses or gets wrong.
//
//  (a) Goal shares. GoalForm saves `reshare(next, i, share)` (app/money/sheets.tsx) and writes it. With three goals the
//      "last other goal takes what rounding leaves" rule can leave it with 0%. lib/money/plans.ts readPlans refuses a
//      goal whose share is under 1 ("Every item must read, or the whole record is refused"), so after the next
//      reload the whole Money page says "Your plans could not be read" and the only way on is "Clear them and start
//      again", losing every goal, bill and subscription (goal 3: plans lost). The path is the stepper's own:
//      add two goals (shares 50/50, then 34/33/33), edit goal 1 to 39%, goal 2 to 90%, then goal 1 to 90%.
//  (b) nextDue (lib/money/math.ts, "The next date on or after `today` that a bill or subscription falls due") gives up
//      after 600 steps. A monthly bill whose first date is typed as, say, 1900-01-15 (the date box accepts it) is shown
//      as due in 1950, in the past, and the Spending tab words it "Due 15 Jan".
//
// Real: reshare, writePlans, readPlans, nextDue. Faked: an in-memory Storage.
import { describe, expect, it } from "vitest";
import { daysBetween, nextDue, type Goal } from "../src/lib/money/math";
import { readPlans, reshare, writePlans, type Plans } from "../src/lib/money/plans";
import { memStore } from "./adversary-d1-harness";

const W = "CWALLETD1GOALSHARESAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const goals = (shares: number[]): Goal[] => shares.map((share, i) => ({ id: `g${i}`, name: `Goal ${i + 1}`, target: BigInt(10_000_000_000), by: "2027-06-30", share }));
const plansOf = (g: Goal[]): Plans => ({ goals: g, gi: 0, bills: [], subs: [], sources: {} });

describe("adversary d1: what the goal sheet saves, the plans reader reads", () => {
  it("control: 34/33/33 saved is read back whole", () => {
    const store = memStore();
    expect(writePlans(store, W, plansOf(goals([34, 33, 33])))).toBe(true);
    expect(readPlans(store, W).ok).toBe(true);
  });

  it("three goals edited through the stepper stay readable: every share is at least 1 and they add to 100", () => {
    let g = goals([34, 33, 33]);
    g = reshare(g, 0, 39); // goal 1 to 39%
    g = reshare(g, 1, 90); // goal 2 to 90% (the stepper stops at 90)
    g = reshare(g, 0, 90); // goal 1 to 90%
    // as it stands the shares are 90, 10 and 0
    const store = memStore();
    expect(writePlans(store, W, plansOf(g))).toBe(true);
    expect(readPlans(store, W).ok).toBe(true); // refused: "unreadable"
  });
});

describe("adversary d1: a bill's next due date is on or after today", () => {
  it("control: a monthly bill first due 2026-10-15 is next due 2026-12-15 from 29 Nov", () => {
    expect(nextDue("2026-11-29", "2026-10-15", 1)).toBe("2026-12-15");
  });

  it("a monthly bill first dated 1900-01-15 is next due on or after today", () => {
    expect(daysBetween("2026-11-29", nextDue("2026-11-29", "1900-01-15", 1))).toBeGreaterThanOrEqual(0); // gives 1950-01-15
  });
});

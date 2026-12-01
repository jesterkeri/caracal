// Adversary d24 (1): the Move to Spend sheet says "Your Goal pot still covers <goal>" about a goal the pot is nowhere near.
//
// A 1,000 USDC goal due in twelve months, with 100 USDC in the Goal pot, all of it arrived this month. The goal needs
// about 83.33 USDC a month and this month's arrivals (100) already exceed that, so goalMonth (lib/money/math.ts) says
// nothing more is needed this month, and moving 10 USDC out leaves the pot at 90, still above the month's need. Safe to
// spend therefore goes up by the whole 10, and the sheet's third sentence (sheets.tsx, MoveForm, the branch for "the
// goals need no more and nothing extra is held back") says:
//     "Safe to spend goes up by about N15,000.00, all of the N15,000.00 you move. Your Goal pot still covers Laptop."
// (the harness's text() leaves out the naira amounts, which are components it does not expand)
// The pot (90 USDC) holds 9% of the 1,000 USDC Laptop. "covers Laptop" says the goal is funded; what is true is only
// that this MONTH's need is met. d8 (2) wrote the sentence for "the pot still covers the goal after the move" and d11
// made it hold back when the move empties the pot, but a partly emptied pot of a goal that is far from reached still
// gets it.
//
// Promises: standing product rule "a page never claims what it does not know" (and states nothing false); task goal 5
// (a page states something false); decisions row d8 (2): the sentence is for the case where "the pot still covers the
// goal after the move"; the Savings tab for the same pot says "9% of the way".
//
// Real: MoveForm (through MoneySheets and the d1 harness), lib/money/math safeToSpend and goalMonth. Faked: React's
// useState (slot list), the browser store, window.location.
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

const WALLET = "CWALLETD24COVERSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-30";
const RATE = "1500.00";
const usdc = (n: number) => BigInt(n) * BigInt(10_000_000);

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

/** The Move sheet's sentence about Safe to spend, after typing `move` USDC, for a goal of `target` with `pot` in the Goal pot (all of it arrived this month). */
function sentence(target: number, pot: number, move: number): string {
  const goal: Goal = { id: "g1", name: "Laptop", target: usdc(target), by: "2027-11-30", share: 100 };
  const plans: Plans = { goals: [goal], gi: 0, bills: [], subs: [], sources: {} };
  const SPEND = 500;
  const input = (spend: bigint, goalPot: bigint) => ({ spendUnits: spend, goalPotUnits: goalPot, taxPotUnits: BigInt(0), goalThisMonthUnits: usdc(pot), goals: [goal], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY });
  const sheets = MoneySheets({
    open: { kind: "move" },
    onClose: () => {},
    plans,
    wallet: WALLET,
    today: TODAY,
    rate: { rate: RATE, day: TODAY },
    savePlans: () => true,
    toast: () => {},
    goalThisMonthUnits: usdc(pot),
    goalPotUnits: usdc(pot),
    safeNow: safeToSpend(input(usdc(SPEND), usdc(pot)))!.safeKobo,
    // The page's own safeAfterMove: the same Safe to spend with the moved amount in Spend and out of the pot.
    safeAfterMove: (v) => safeToSpend(input(usdc(SPEND) + v, usdc(pot) - v))!.safeKobo,
  });
  const el = componentNamed(sheets, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  const first = render();
  const amount = find(first, (e) => e.props.id === "m-amt")!;
  // AmountLine is a component the harness does not expand: its onChange takes the typed text.
  (amount.props.onChange as (v: string) => void)(String(move));
  const p = find(render(), (e) => e.type === "p" && text(e).includes("Safe to spend goes up by about"));
  return p ? text(p) : "";
}

describe("adversary d24: the Move sheet does not say the Goal pot covers a goal it is far from", () => {
  it("control: a 50 USDC goal, 100 in the pot, 10 moved: 90 is still above the target, and the sheet says Safe to spend goes up by all of it", () => {
    expect(sentence(50, 100, 10)).toContain("all of the");
  });

  it("control: for the 1,000 USDC goal the sheet is in the same branch (Safe to spend goes up by all of what is moved)", () => {
    expect(sentence(1000, 100, 10)).toContain("goes up by about , all of the  you move.");
  });

  it("a 1,000 USDC goal with 90 USDC left in the pot: it does not say the pot 'still covers Laptop'", () => {
    expect(sentence(1000, 100, 10)).not.toContain("still covers Laptop");
  });
});

// Adversary d11 (3): the goal sheet and the Savings tab state different monthly needs for the same goal.
// d10 made the Savings tab (and Safe to spend) work a goal's monthly need from the Goal pot as the month began (today's pot
// less this month's arrivals). The goal sheet's "That's X USDC a month" still works it from today's pot, which already holds
// this month's arrivals. A goal of 100 USDC due in 5 months with 40 USDC already in the pot, all of it arrived this month:
// the sheet says 12.00 USDC a month, the Savings tab, once the goal is saved (or for the goal as it stands), says 20.00.
//
// Promises: lib/money/math.ts `goalQuota` ("what a goal still needs each month") used once for the figure on screen; the
// decisions row d10 ("The need is now worked from the pot as the month began"); task goal 1 (a goal's monthly need is wrong
// on screen). A fix that gives the sheet the same start-of-month pot passes this test; so does one that changes both.
//
// The sheet now takes this month's Goal arrivals (it had none to take when this test was written); sheetNeed passes
// the scenario's own, 0 in the control and 40 in the second test. No assertion changed.
// Real: GoalForm (through MoneySheets and the d1 harness) and SavingsTab, lib/money. Faked: React's useState, the store.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { SavingsTab } from "../src/app/money/savings-tab";
import type { Goal } from "../src/lib/money/math";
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

const WALLET = "CWALLETD11GOALSHEETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-30";
const usdc = (n: number) => BigInt(n) * BigInt(10_000_000);
const goal: Goal = { id: "g1", name: "Laptop", target: usdc(100), by: "2027-04-30", share: 100 };
const plans: Plans = { goals: [goal], gi: 0, bills: [], subs: [], sources: {} };

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

/** What the goal sheet says a goal costs a month, with `pot` in the Goal pot of which `thisMonth` arrived this month. (No rate, so USDC only.) */
function sheetNeed(thisMonth: number): string {
  const sheets = MoneySheets({ open: { kind: "goal", isNew: false }, onClose: () => {}, plans, wallet: WALLET, today: TODAY, rate: null, savePlans: () => true, toast: () => {}, goalThisMonthUnits: usdc(thisMonth), goalPotUnits: usdc(40), safeNow: null, safeAfterMove: () => null });
  const el = componentNamed(sheets, "GoalForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  const p = find(render(), (e) => e.type === "p" && text(e).includes("a month"))!;
  return text(p);
}

/** What the Savings tab says the same goal costs a month. */
function savingsNeed(thisMonth: number): string {
  const tree = SavingsTab({ today: TODAY, rate: null, plans, goalPotUnits: usdc(40), goalThisMonthUnits: usdc(thisMonth), monthReadFrom: null, taxBps: 1000, goalBps: 1000, pays: [], onGoal: () => {}, onMove: () => {}, onPickGoal: () => {} });
  const stat = find(tree, (e) => e.props.className === "mo-stat" && text(e).includes("a month until"))!;
  return text(stat);
}

describe("adversary d11: one goal, one monthly need", () => {
  it("control: nothing arrived this month, so the pot is the month's start and the sheet and the Savings tab agree (12.00 USDC a month)", () => {
    expect(sheetNeed(0)).toContain("12.00 USDC a month");
    expect(savingsNeed(0)).toContain("12.00USDC a month");
  });

  it("40 of the 40 in the pot arrived this month: the sheet and the Savings tab say the same figure", () => {
    const sheet = /([\d,]+\.\d\d) USDC a month/.exec(sheetNeed(40))![1];
    const savings = /([\d,]+\.\d\d)USDC a month/.exec(savingsNeed(40))![1];
    expect(sheet).toBe(savings);
  });
});

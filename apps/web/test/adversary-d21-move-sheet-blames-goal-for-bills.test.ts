// Adversary d21 (3): the Move to Spend sheet says "<goal> will then need more each month, and the extra is held back"
// when the goal needs nothing more and the extra is held back for the person's bills.
//
// Promise: standing rule "a page never claims what it does not know" and goal 5 (a page states something false). The
// sheet (app/money/sheets.tsx MoveForm) picks that sentence from `vK - up > 1` alone (d20), i.e. from the gap between
// what is moved and what Safe to spend gains. A gap has two causes: the Goal pot no longer covers the goal (d8), or the
// Spend pot still does not cover what is held back (bills, subscriptions, tax). With bills larger than the Spend pot, part
// of the moved money first covers the bills, so the gap is real, but the goal's need is unchanged and the sentence
// blames the goal. The d8 and d20 tests use no bills, so they never reach this.
//
// Real: MoveForm (through MoneySheets and the d1 harness), lib/money/math safeToSpend and goalMonth (the page's own
// figures). Faked: React's useState (slot list), the browser store (in memory), window.location.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { goalMonth, safeToSpend, type Bill, type Goal } from "../src/lib/money/math";
import type { Plans } from "../src/lib/money/plans";
import { all, componentNamed, find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD21MOVEBILLSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = "1500.00";
const usdc = (n: number) => BigInt(n) * BigInt(10_000_000);
const POT = usdc(1000);

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

/** The Move sheet for a goal of `target` USDC, a Goal pot of 1000 USDC, a Spend pot of `spend` USDC and `bills`. */
function sheet(target: number, spend: number, bills: Bill[], amount: string) {
  const goal: Goal = { id: "g1", name: "Laptop", target: usdc(target), by: "2027-06-30", share: 100 };
  const plans: Plans = { goals: [goal], gi: 0, bills, subs: [], sources: {} };
  const safe = (s: bigint, pot: bigint) => safeToSpend({ spendUnits: s, goalPotUnits: pot, taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [goal], bills, subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY })!.safeKobo;
  const sheets = MoneySheets({ open: { kind: "move" }, onClose: () => {}, plans, wallet: WALLET, today: TODAY, rate: { rate: RATE, day: TODAY }, savePlans: () => true, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: POT, safeNow: safe(usdc(spend), POT), safeAfterMove: (v) => safe(usdc(spend) + v, POT - v) });
  const el = componentNamed(sheets, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.props.id === "m-amt")!.props.onChange as (v: string) => void)(amount);
  const p = find(render(), (e) => e.type === "p" && text(e).includes("Safe to spend goes up by about"))!;
  const kobos = all(p).filter((e) => typeof e.props.kobo === "bigint").map((e) => e.props.kobo as bigint);
  const need = (pot: bigint) => goalMonth(goal, pot, BigInt(0), TODAY).quota;
  return { words: text(p), up: kobos[0]!, full: kobos[1]!, needBefore: need(POT), needAfter: need(POT - usdc(Number(amount))) };
}

// 20,000 naira a month for rent, due soon: more than a 10 USDC Spend pot (15,000 naira at 1,500).
const RENT: Bill = { id: "b1", name: "Rent", kobo: BigInt(2_000_000), every: "month", due: "2026-12-01" };

describe("adversary d21: the Move sheet's reason for a Safe to spend gain below the amount moved", () => {
  it("control: with no bills, a move that leaves the goal short blames the goal, and the goal's need did rise", () => {
    const s = sheet(950, 50, [], "100");
    expect(s.needAfter).toBeGreaterThan(s.needBefore);
    expect(s.up).toBeLessThan(s.full);
    expect(s.words).toContain("will then need more each month");
  });

  it("control: bills larger than the Spend pot make Safe to spend gain less than the 10 USDC moved, with the goal untouched", () => {
    const s = sheet(100, 10, [RENT], "10"); // 1000 -> 990 USDC in the pot: the 100 USDC target is still covered
    expect(s.needBefore).toBe(BigInt(0));
    expect(s.needAfter).toBe(BigInt(0));
    expect(s.up).toBeLessThan(s.full - BigInt(1)); // part of the move first covers the rent
  });

  it("when the goal needs nothing more, the sheet does not say it will need more each month", () => {
    const s = sheet(100, 10, [RENT], "10");
    expect(s.words).not.toContain("will then need more each month");
  });
});

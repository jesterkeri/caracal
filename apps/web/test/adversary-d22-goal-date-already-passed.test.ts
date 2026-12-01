// Adversary d22 (2): after a goal's "reach it by" date has passed, the Money page still speaks as if it were ahead.
//
// Promise: standing product rule "a page never claims what it does not know" and goal 5 of this pass (a page states
// something false). A goal's date is one of the half-year ends goalDates() offers, so every goal's date passes in time.
// lib/money/math.ts monthsLeft() clamps a past date to 1 month ("a goal due this month needs it all now"), and the pages
// then print the date as if it were still to come:
//   - Savings: "<N> USDC a month until Jun 2026" (app/money/savings-tab.tsx) with today in November 2026;
//   - Move to Spend: "moving money out before 30 Jun 2026 ... asks your security questions" and, in the questions step,
//     "You are taking X USDC out of your Goal pot before 30 Jun 2026" (app/money/sheets.tsx MoveForm), though money taken
//     out after the date is not "before" it, and nothing on the page says the date has passed.
//
// Real: SavingsTab and MoveForm (through the d1 harness), lib/money. Faked: React's useState (slot list), the browser
// store (in memory), window.location.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { SavingsTab } from "../src/app/money/savings-tab";
import type { Goal } from "../src/lib/money/math";
import type { Plans } from "../src/lib/money/plans";
import { makeQuestion, writeQuestions } from "../src/lib/money/questions";
import { browserStore } from "@/lib/auth/wallet-binding";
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

const WALLET = "CWALLETD22GOALDATEPASSEDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = "1500.00";
const usdc = (n: number) => BigInt(n) * BigInt(10_000_000);
const POT = usdc(300);

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

const goal = (by: string): Goal => ({ id: "g1", name: "Laptop", target: usdc(1000), by, share: 100 });
const plansOf = (by: string): Plans => ({ goals: [goal(by)], gi: 0, bills: [], subs: [], sources: {} });

function savingsWords(by: string) {
  return text(
    mount(SavingsTab, {
      today: TODAY,
      rate: RATE,
      plans: plansOf(by),
      goalPotUnits: POT,
      goalThisMonthUnits: BigInt(0),
      monthReadFrom: null,
      taxBps: 1000,
      goalBps: 2000,
      pays: [],
      onGoal: () => {},
      onMove: () => {},
      onPickGoal: () => {},
    })(),
  );
}

async function moveWords(by: string) {
  await writeQuestions(browserStore, WALLET, [await makeQuestion("Name of your first primary school", "St Mary"), await makeQuestion("City your mother was born in", "Lagos")]);
  const sheets = MoneySheets({ open: { kind: "move" }, onClose: () => {}, plans: plansOf(by), wallet: WALLET, today: TODAY, rate: { rate: RATE, day: TODAY }, savePlans: () => true, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: POT, safeNow: null, safeAfterMove: () => null });
  const el = componentNamed(sheets, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  const amountStep = text(render());
  (find(render(), (e) => e.props.id === "m-amt")!.props.onChange as (v: string) => void)("50");
  (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
  return { amountStep, questionStep: text(render()) };
}

describe("adversary d22: a goal date that has passed is not spoken of as ahead", () => {
  it("control: a goal due 30 Jun 2027 is 'until Jun 2027' on Savings and 'before 30 Jun 2027' on the Move sheet", async () => {
    expect(savingsWords("2027-06-30")).toContain("until Jun 2027");
    const w = await moveWords("2027-06-30");
    expect(w.amountStep).toContain("before 30 Jun 2027");
    expect(w.questionStep).toContain("before 30 Jun 2027");
  });

  it("Savings does not say the monthly need runs 'until Jun 2026' on 29 Nov 2026", () => {
    expect(savingsWords("2026-06-30")).not.toContain("until Jun 2026");
  });

  it("the Move sheet does not say money is taken out 'before 30 Jun 2026' on 29 Nov 2026", async () => {
    const w = await moveWords("2026-06-30");
    expect(w.amountStep).not.toContain("before 30 Jun 2026");
    expect(w.questionStep).not.toContain("before 30 Jun 2026");
  });
});

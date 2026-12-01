// Adversary d4 (1): the goal sheet works out which goal it is editing from the plans' "goal shown" index (gi) every time
// it renders, and again at the press of Save. So when another tab picks a different goal while the sheet is open here,
// the storage event hands the sheet plans with a new gi, and Save writes what was typed for goal 1 over goal 2: goal 2's
// name, target and date are gone from the saved plans, silently.
//
// Reached as a person would: two goals; tab A opens "Edit goal" on goal 1 and renames it and changes its target; tab B
// (same browser, same wallet) taps goal 2 in the goals bar, which saves gi = 1 (money/page.tsx onPickGoal), and tab A's
// storage listener (use-money.ts) re-reads the plans and hands them to the open sheet; tab A presses Save.
//
// Promises: goal 3 of the pass, "Plans are lost, half read, read as someone else's, or silently overwritten (including
// across tabs sharing localStorage...)"; the sheet's footer, "A goal is a plan. Changing it moves no money." (it must
// not change another goal either); use-money.ts, "Plans changed in another tab are read again here."
//
// Real: GoalForm (through MoneySheets and the d1 harness), lib/money/plans. Faked: React's useState (slot list), the
// browser store (in memory). Security questions are already set, so the sheet asks nothing and hashes nothing.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import { reshare, type Plans } from "../src/lib/money/plans";
import { QLIST, makeQuestion, writeQuestions } from "../src/lib/money/questions";
import type { Goal } from "../src/lib/money/math";
import { change, componentNamed, find, mount, submit } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD4GOALOTHERTABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const goal = (id: string, name: string, target: number, share: number): Goal => ({ id, name, target: BigInt(target) * BigInt(10_000_000), by: "2027-06-30", share });

beforeEach(async () => {
  store.m.clear();
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
});

const two = (gi: number): Plans => ({ goals: reshare([goal("g1", "Laptop", 1500, 100), goal("g2", "Rent", 900, 1)], 1, 50), gi, bills: [], subs: [], sources: {} });

/**
 * Opens the goal sheet with plans at `gi`, types a new name and target, then (when `otherTabPicks` is set) lets the
 * plans the sheet is given change to that gi, as a storage event does, and presses Save. Returns what it asked to save.
 */
async function editThenSave(otherTabPicks: number | null): Promise<Plans | null> {
  let saved: Plans | null = null;
  const base = two(0);
  const sheets = MoneySheets({
    open: { kind: "goal", isNew: false },
    onClose: () => {},
    plans: base,
    wallet: WALLET,
    today: "2026-11-29",
    rate: { rate: "1500.00", day: "2026-11-29" },
    savePlans: (p) => {
      saved = p;
      return true;
    },
    toast: () => {},
    goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(0),
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, "GoalForm")!;
  const props = { ...el.props } as { plans: Plans };
  const render = mount(el.type as (p: unknown) => unknown, props);
  let tree = render();
  (find(tree, (e) => typeof e.type === "function" && e.props.id === "g-amt")!.props.onChange as (v: string) => void)("2000");
  (find(tree, (e) => e.type === "input" && e.props.className === "input" && e.props.placeholder === undefined)!.props.onChange as (e: unknown) => void)(change("Laptop and desk"));
  if (otherTabPicks !== null) props.plans = { ...base, gi: otherTabPicks }; // the storage event's new plans
  tree = render();
  await (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  return saved;
}

describe("adversary d4: the goal sheet edits the goal it was opened on, not whichever goal is shown now", () => {
  it("control: with no other tab, only goal 1 changes", async () => {
    const saved = await editThenSave(null);
    expect(saved).not.toBeNull();
    const [g1, g2] = saved!.goals;
    expect(g1!.name).toBe("Laptop and desk");
    expect(g1!.target).toBe(BigInt(2000) * BigInt(10_000_000));
    expect(g2!.name).toBe("Rent");
    expect(g2!.target).toBe(BigInt(900) * BigInt(10_000_000));
  });

  it("another tab picks goal 2 while the sheet is open: goal 2 is not overwritten by what was typed for goal 1", async () => {
    const saved = await editThenSave(1);
    // Either the save is refused or it leaves goal 2 as it was; it must never put goal 1's edits on goal 2.
    const g2 = saved?.goals.find((g) => g.id === "g2");
    if (saved) {
      expect(g2).toBeDefined();
      expect(g2!.name).toBe("Rent");
      expect(g2!.target).toBe(BigInt(900) * BigInt(10_000_000));
    }
  });
});

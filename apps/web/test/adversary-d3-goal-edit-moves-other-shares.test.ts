// Adversary d3 (2): saving a goal on the goal sheet without touching its share (for example only renaming it) changes
// the shares of the person's OTHER goals. Every save runs reshare(), which gives the other goals "1% each plus the rest
// in their old proportions", but their old shares already include that 1%, so the proportions drift each time.
//
// Reached through the sheet as a person would: two goals at 50/50; edit goal 1 and set its share to 90 (90/10); add a
// third goal at 50 (44/6/50); then edit goal 3 and change only its name: the shares of goals 1 and 2 become 43 and 7.
// A share is what the goal "owns" of the Goal pot (savings-tab.tsx goalSaved), so goal 1's saved amount and monthly
// need, and Safe to spend, move on a save that was meant to change a name.
//
// Promises: lib/money/plans.ts reshare comment, "the others share the rest in their old proportions"; the goal sheet,
// app/money/sheets.tsx footer, "A goal is a plan. Changing it moves no money."; goal 3 of the pass, plans "silently
// overwritten".
//
// Real: GoalForm (through MoneySheets and the d1 harness), lib/money/plans reshare. Faked: React's useState (slot
// list), the browser store (in memory).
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

const WALLET = "CWALLETD3GOALSHARESAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const goal = (id: string, share: number): Goal => ({ id, name: id, target: BigInt(15_000_000_000), by: "2027-06-30", share });

beforeEach(async () => {
  store.m.clear();
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
});

/** The shares as the sheet leaves them after the steps above (each step is the sheet's own reshare call). */
function threeGoals(): Goal[] {
  let gs = reshare([goal("g1", 100), goal("g2", 1)], 1, 50); // add goal 2 at 50
  gs = reshare(gs, 0, 90); // edit goal 1, share 90
  return reshare([...gs, goal("g3", 1)], 2, 50); // add goal 3 at 50
}

/** Opens the goal sheet on the goal at `gi`, changes only its name, and returns the goals it asked to save. */
async function renameOnly(goals: Goal[], gi: number): Promise<Goal[]> {
  let saved: Goal[] = [];
  const plans: Plans = { goals, gi, bills: [], subs: [], sources: {} };
  const sheets = MoneySheets({
    open: { kind: "goal", isNew: false },
    onClose: () => {},
    plans,
    wallet: WALLET,
    today: "2026-11-29",
    rate: { rate: "1500.00", day: "2026-11-29" },
    savePlans: (p) => {
      saved = p.goals;
      return true;
    },
    toast: () => {},
    goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(0),
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, "GoalForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  let tree = render();
  const name = find(tree, (e) => e.type === "input" && e.props.className === "input" && e.props.placeholder === undefined)!;
  (name.props.onChange as (e: unknown) => void)(change("Renamed"));
  tree = render();
  await (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  return saved;
}

describe("adversary d3: saving a goal leaves the other goals' shares alone", () => {
  it("control: the three goals the steps above make are 44, 6 and 50, adding to 100", () => {
    expect(threeGoals().map((g) => g.share)).toEqual([44, 6, 50]);
  });

  it("control: two goals renamed keep their shares", async () => {
    const two = reshare([goal("g1", 100), goal("g2", 1)], 1, 50);
    const saved = await renameOnly(two, 1);
    expect(saved.map((g) => g.share)).toEqual([50, 50]);
  });

  it("renaming goal 3 (share unchanged at 50) does not change goals 1 and 2", async () => {
    const before = threeGoals();
    const saved = await renameOnly(before, 2);
    expect(saved.map((g) => g.name)).toEqual(["g1", "g2", "Renamed"]);
    expect(saved.map((g) => g.share)).toEqual(before.map((g) => g.share));
  });
});

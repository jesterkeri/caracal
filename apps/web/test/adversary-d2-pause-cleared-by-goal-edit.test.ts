// Adversary d2 (2): the 24-hour pause after three wrong security answers can be cleared from the Money page, without
// knowing the old answers, by editing the goal and choosing "Change them".
//
// Promises: lib/money/questions.ts header, "Three wrong tries pause early withdrawals for 24 hours"; the paused sheet
// in app/money/sheets.tsx, "Too many wrong answers, so taking money out early is paused until tomorrow"; the task's
// goal 4, "the security questions or the 24-hour pause can be got past from the Money page". GoalForm.save, when the
// person has pressed "Change them", writes new questions and calls writeTries(store, wallet, 0), which removes the
// wrong-tries record. Nothing asks for the old answers first. The Move sheet then reads no pause and opens at its
// first stage, where the new answers pass.
//
// Real: GoalForm and MoveForm (through MoneySheets and the d1 harness), lib/money/questions (real SHA-256 through
// Node's crypto). Faked: React's useState (slot list), the browser store (in memory), window.location.assign.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import type { Plans } from "../src/lib/money/plans";
import { MAX_TRIES, QLIST, makeQuestion, readTries, writeQuestions, writeTries } from "../src/lib/money/questions";
import { all, change, componentNamed, find, mount, submit, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD2PAUSECLEAREDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: BigInt(15_000_000_000), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
const assigned: string[] = [];

const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;

beforeEach(async () => {
  assigned.length = 0;
  store.m.clear();
  (globalThis as unknown as { window: unknown }).window = { location: { assign: (u: string) => assigned.push(u) } };
  // Questions set with answers the person knows, then three wrong tries: paused.
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
  writeTries(store, WALLET, MAX_TRIES);
});

const sheets = (open: Parameters<typeof MoneySheets>[0]["open"], savePlans: (p: Plans) => boolean = () => true) =>
  MoneySheets({ open, onClose: () => {}, plans, wallet: WALLET, today: "2026-11-29", rate: { rate: "1500.00", day: "2026-11-29" }, savePlans, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(1_000_000_000), safeNow: null, safeAfterMove: () => null });

/** The Move to Spend sheet, freshly opened. */
const moveSheet = () => {
  const el = componentNamed(sheets({ kind: "move" }), "MoveForm")!;
  return text(mount(el.type as (p: unknown) => unknown, el.props)());
};

describe("adversary d2: the 24-hour pause holds until it ends", () => {
  it("control: after three wrong tries the Move sheet says it is paused", () => {
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
    expect(moveSheet()).toContain("Paused for 24 hours");
  });

  /** Presses "Change them", answers both new questions and presses Save on the goal sheet. */
  async function changeQuestions(savePlans: (p: Plans) => boolean) {
    const el = componentNamed(sheets({ kind: "goal", isNew: false }, savePlans), "GoalForm")!;
    const render = mount(el.type as (p: unknown) => unknown, el.props);
    let tree = render();
    (find(tree, (e) => e.type === "button" && text(e).endsWith("Change them"))!.props.onClick as () => void)();
    tree = render();
    const answers = all(tree).filter((e) => e.props.placeholder === "Your answer");
    expect(answers).toHaveLength(2);
    (answers[0]!.props.onChange as (e: unknown) => void)(change("anything"));
    (answers[1]!.props.onChange as (e: unknown) => void)(change("else"));
    tree = render();
    await (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  }

  it("a goal save this browser refuses ('nothing changed') leaves the old questions and the pause as they were", async () => {
    const before = store.m.get(`caracal-goal-questions-v1:${WALLET}`);
    await changeQuestions(() => false);
    expect(store.m.get(`caracal-goal-questions-v1:${WALLET}`)).toBe(before); // replaced: the new questions were written before the refused save
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
  });

  it("editing the goal and changing the questions does not lift the pause", async () => {
    await changeQuestions(() => true);

    expect(readTries(store, WALLET).pausedUntil).not.toBeNull(); // cleared: writeTries(..., 0) removed the record
    expect(moveSheet()).toContain("Paused for 24 hours");
  });
});

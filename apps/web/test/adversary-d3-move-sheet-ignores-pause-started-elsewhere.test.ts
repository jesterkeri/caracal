// Adversary d3 (4): a Move to Spend sheet that was already showing its questions when another tab (or another copy of
// the sheet) used up the three tries keeps accepting answers during the 24-hour pause: its "Check answers" never reads
// the pause again, a right answer opens /split with the move filled in AND clears the pause record (writeTries(0)), and
// a wrong one is one more guess. Every sheet opened before the pause is one more guess for someone without the answers.
// (The goal sheet's "Change them" does read the pause again at the press, so it is not affected.)
//
// Promises: lib/money/questions.ts header, "Three wrong tries pause early withdrawals for 24 hours"; the paused card in
// app/money/sheets.tsx, "taking money out early is paused until tomorrow"; decisions row "Adversary d2" (1): the pause
// "cannot be got past from Money"; goal 4 of the pass.
//
// Real: MoveForm (through MoneySheets and the d1 harness), lib/money/questions (real SHA-256 through Node's crypto).
// Faked: React's useState (slot list), the browser store (in memory), window.location.assign.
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

const WALLET = "CWALLETD3STALEPAUSEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: BigInt(15_000_000_000), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const assigned: string[] = [];

beforeEach(async () => {
  assigned.length = 0;
  store.m.clear();
  (globalThis as unknown as { window: unknown }).window = { location: { assign: (u: string) => assigned.push(u) } };
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
});

/** Opens the Move sheet, presses Move, and returns the questions stage with a way to answer it. */
function atQuestions() {
  const sheets = MoneySheets({ open: { kind: "move" }, onClose: () => {}, plans, wallet: WALLET, today: "2026-11-29", rate: { rate: "1500.00", day: "2026-11-29" }, savePlans: () => true, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(1_000_000_000), safeNow: null, safeAfterMove: () => null });
  const el = componentNamed(sheets, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit());
  const tree = render();
  expect(text(tree)).toContain("Check answers");
  return {
    render,
    async answer(a: [string, string]) {
      const inputs = all(render()).filter((e) => e.type === "input" && e.props.placeholder === "Your answer");
      inputs.forEach((e, i) => (e.props.onChange as (e: unknown) => void)(change(a[i]!)));
      await (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
    },
  };
}

describe("adversary d3: the Move sheet and a pause that began elsewhere", () => {
  it("control: right answers with no pause open /split with the move filled in", async () => {
    const sheet = atQuestions();
    await sheet.answer(["St Mary", "kano"]);
    expect(assigned).toEqual(["/split?move=goal&amount=100#move"]);
  });

  it("control: three wrong tries in one sheet pause it and nothing opens", async () => {
    const sheet = atQuestions();
    for (let i = 0; i < MAX_TRIES; i++) await sheet.answer(["no", "no"]);
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
    expect(text(sheet.render())).toContain("Paused for 24 hours");
    expect(assigned).toEqual([]);
  });

  it("right answers in a sheet opened before another tab used up the tries do not open /split or lift the pause", async () => {
    const sheet = atQuestions();
    writeTries(store, WALLET, MAX_TRIES); // another tab: three wrong answers, so the 24-hour pause has begun
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
    await sheet.answer(["St Mary", "kano"]);
    expect(assigned).toEqual([]);
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
  });
});

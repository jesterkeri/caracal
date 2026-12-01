// Adversary d5 (1): when this browser will not keep what the page writes (storage full, a private window), the count of
// wrong security answers is never kept (questions.ts writeTries swallows the failure), so the Move sheet can be tried
// without limit: the 24-hour pause never starts however many wrong answers are given, and every wrong answer still
// says "2 tries left" (the sheet works that number out from the count it just failed to save, not from storage).
//
// Promises: lib/money/questions.ts header, "Three wrong tries pause early withdrawals for 24 hours"; the task spec, "three
// wrong answers pause early withdrawals for 24 hours"; the sheet's own line, "N tries left before early withdrawals
// pause for 24 hours" (it must not say so when no count is being kept). Every other write on this page (plans, the
// questions) is read back and refused with "This browser did not keep it" when storage refuses; the tries write is the
// one that fails open. Goal 4 and goal 5 of the pass ("storage that refuses writes").
//
// Real: MoveForm (through MoneySheets and the d1 harness), lib/money/questions (real SHA-256 through Node's crypto).
// Faked: React's useState (slot list), the browser store (in memory; after the questions are set its setItem throws a
// QuotaExceededError, as a full or blocked browser does), window.location.assign.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import type { Plans } from "../src/lib/money/plans";
import { MAX_TRIES, QLIST, makeQuestion, readTries, writeQuestions } from "../src/lib/money/questions";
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

const WALLET = "CWALLETD5STORAGEREFUSESAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: BigInt(15_000_000_000), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const realSetItem = store.setItem;
const assigned: string[] = [];

beforeEach(async () => {
  assigned.length = 0;
  store.m.clear();
  store.setItem = realSetItem;
  (globalThis as unknown as { window: unknown }).window = { location: { assign: (u: string) => assigned.push(u) } };
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
});
afterEach(() => {
  store.setItem = realSetItem;
});

/** Opens the Move sheet, presses Move, and returns the questions stage with a way to answer it. */
function atQuestions() {
  const sheets = MoneySheets({ open: { kind: "move" }, onClose: () => {}, plans, wallet: WALLET, today: "2026-11-29", rate: { rate: "1500.00", day: "2026-11-29" }, savePlans: () => true, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(1_000_000_000), safeNow: null, safeAfterMove: () => null });
  const el = componentNamed(sheets, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit());
  expect(text(render())).toContain("Check answers");
  return {
    render,
    async answer(a: [string, string]) {
      const inputs = all(render()).filter((e) => e.type === "input" && e.props.placeholder === "Your answer");
      inputs.forEach((e, i) => (e.props.onChange as (e: unknown) => void)(change(a[i]!)));
      await (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
    },
  };
}

const refuse = () => {
  store.setItem = () => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  };
};

describe("adversary d5: the pause when this browser will not keep the count of wrong answers", () => {
  it("control: with working storage, three wrong tries pause the sheet and nothing opens", async () => {
    const sheet = atQuestions();
    for (let i = 0; i < MAX_TRIES; i++) await sheet.answer(["no", "no"]);
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
    expect(text(sheet.render())).toContain("Paused for 24 hours");
    expect(assigned).toEqual([]);
  });

  it("with storage refusing writes, three wrong tries still stop the sheet taking more answers", async () => {
    const sheet = atQuestions();
    refuse();
    for (let i = 0; i < MAX_TRIES; i++) await sheet.answer(["no", "no"]);
    // Paused (or refused with a message): either way the sheet no longer offers another try.
    expect(text(sheet.render())).not.toContain("Check answers");
    expect(assigned).toEqual([]);
  });

  it("with storage refusing writes, the sheet does not say '2 tries left' again after every wrong answer", async () => {
    const sheet = atQuestions();
    refuse();
    const said: string[] = [];
    for (let i = 0; i < 6; i++) {
      await sheet.answer(["no", "no"]);
      said.push(text(sheet.render()).match(/(\d+) tries? left\./)?.[0] ?? "(no count)");
    }
    // Six wrong answers have been given. The count shown must not be the same "2 tries left" every time.
    expect(new Set(said).size).toBeGreaterThan(1);
  });
});

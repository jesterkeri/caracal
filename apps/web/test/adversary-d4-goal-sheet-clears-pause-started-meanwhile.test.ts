// Adversary d4 (2): the goal sheet's "Change them" (new security questions, which needs the current answers) reads the
// 24-hour pause once, at the press, and then awaits the hashing of the answers. If the pause starts in that window (the
// third wrong answer in another tab or on the Move to Spend sheet), the sheet still goes on: a right answer ends with
// writeTries(..., 0), which removes the tries record and so ENDS the pause that has just begun, and the new questions
// are written. d3 fixed exactly this on the Move to Spend sheet ("the pause is now read again at the press and after the
// check"); the goal sheet has the same await and was not given the second read.
//
// Promises: docs/decisions.md d2 (1), "Changing questions already set needs their current answers (a wrong one counts as
// a try; refused while paused ...)"; d3 (3), a right answer "opened /split and cleared the pause"; goal 4 of the pass,
// "the 24-hour pause can be got past, or changed, from these pages without the answers".
//
// The window is made by the hashing itself: the first digest call writes the third wrong try, as the other tab would,
// before the real digest runs. Real: GoalForm (through MoneySheets and the d1 harness), lib/money/questions and Web
// Crypto. Faked: React's useState (slot list), the browser store (in memory).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import type { Plans } from "../src/lib/money/plans";
import { MAX_TRIES, QLIST, answersMatch, makeQuestion, readQuestions, readTries, writeQuestions, writeTries, type Question } from "../src/lib/money/questions";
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

const WALLET = "CWALLETD4GOALPAUSERACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: BigInt(15_000_000_000), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
let first: Question[];

beforeEach(async () => {
  store.m.clear();
  first = [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")];
  writeQuestions(store, WALLET, first);
});
afterEach(() => vi.restoreAllMocks());

/** Opens the goal sheet, presses "Change them", types the current and the new answers, and presses Save. */
async function changeQuestions(onFirstDigest: (() => void) | null): Promise<{ saved: boolean }> {
  let saved = false;
  const sheets = MoneySheets({
    open: { kind: "goal", isNew: false },
    onClose: () => {},
    plans,
    wallet: WALLET,
    today: "2026-11-29",
    rate: { rate: "1500.00", day: "2026-11-29" },
    savePlans: () => {
      saved = true;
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
  (find(tree, (e) => e.type === "button" && e.props.className === "gm-link sl")!.props.onClick as () => void)(); // Change them
  tree = render();
  const typed = (placeholder: string, nth: number, v: string) => {
    const inputs = [] as { props: Record<string, unknown> }[];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (typeof n === "object" && n !== null && "props" in n) {
        const e = n as { type: unknown; props: Record<string, unknown> };
        if (e.type === "input" && e.props.placeholder === placeholder) inputs.push(e);
        for (const [k, c] of Object.entries(e.props)) if (k !== "ref" && typeof c !== "function") walk(c);
      }
    };
    walk(tree);
    (inputs[nth]!.props.onChange as (e: unknown) => void)(change(v));
  };
  typed("Current answer", 0, "st mary");
  typed("Current answer", 1, "kano");
  tree = render();
  typed("Your answer", 0, "new school");
  typed("Your answer", 1, "lagos");
  tree = render();
  (find(tree, (e) => typeof e.type === "function" && e.props.id === "g-amt")!.props.onChange as (v: string) => void)("15000");
  (find(tree, (e) => e.type === "input" && e.props.className === "input" && e.props.placeholder === undefined)!.props.onChange as (e: unknown) => void)(change("Laptop"));
  tree = render();
  if (onFirstDigest) {
    const real = crypto.subtle.digest.bind(crypto.subtle);
    let n = 0;
    vi.spyOn(crypto.subtle, "digest").mockImplementation((...a: Parameters<typeof real>) => {
      if (n++ === 0) onFirstDigest();
      return real(...a);
    });
  }
  await (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  return { saved };
}

describe("adversary d4: the goal sheet does not end a pause that began while it checked the answers", () => {
  it("control: right current answers, no pause: the questions change and the goal saves", async () => {
    const r = await changeQuestions(null);
    expect(r.saved).toBe(true);
    expect(await answersMatch(readQuestions(store, WALLET)!, ["new school", "lagos"])).toBe(true);
  });

  it("control: a pause that began before the press refuses the change and keeps the old questions", async () => {
    writeTries(store, WALLET, MAX_TRIES);
    const r = await changeQuestions(null);
    expect(r.saved).toBe(false);
    expect(readQuestions(store, WALLET)).toEqual(first);
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
  });

  it("a pause that begins while the answers are being checked is still in force afterwards, and the questions did not change", async () => {
    await changeQuestions(() => writeTries(store, WALLET, MAX_TRIES));
    // The pause was started by three wrong answers elsewhere, during the check. Whatever the sheet does, it must not end it.
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
    expect(readQuestions(store, WALLET)).toEqual(first);
  });
});

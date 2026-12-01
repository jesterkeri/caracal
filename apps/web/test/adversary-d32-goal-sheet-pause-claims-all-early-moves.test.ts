// Adversary d32 (1): the goal sheet's third wrong answer to "Change them" says "taking money out early and changing your
// questions are paused for 24 hours", with no "from here", although the pause binds the Money page's Move sheet only:
// the Split page moves the Goal pot with the passkey and no answers, and it stays open throughout the pause.
//
// The Move sheet words the same pause correctly ("taking money out early from here is paused until tomorrow ... your
// passkey still controls it", sheets.tsx MoveForm). Codex design R1 (P2) and adversaries d19 and d20 fixed this family of
// overclaims on the other texts of these sheets; this one message was missed.
//
// Promise: the task spec ("a pause to think twice in this browser, not a protection: the passkey protects the money, and
// /split can move the pot without them (the sheets must say so, and must not claim more)"), docs/decisions.md 2026-11-30
// "Codex design R1" (P2) and "Adversary d19" (1), and the header of lib/money/questions.ts ("The Split page (with the
// passkey) can still move the Goal pot, and the pages say so").
//
// A fix that scopes the claim (for example "taking money out early from here ...") or drops it passes this test.
// Real: GoalForm and MoveForm (through MoneySheets and the d1 harness), lib/money/questions (real SHA-256).
// Faked: React's useState (slot list), the browser store (in memory).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import type { Plans } from "../src/lib/money/plans";
import { QLIST, makeQuestion, readTries, writeQuestions, writeTries } from "../src/lib/money/questions";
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

const WALLET = "CWALLETD32PAUSECLAIMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: BigInt(15_000_000_000), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;

/** Words that say the pause is limited to this page or leave the Split page out. */
const SCOPED = /from here|from this page|on this page|from the money page|in money|split page|\/split/i;

const sheets = (open: { kind: "goal"; isNew: false } | { kind: "move" }) =>
  MoneySheets({ open, onClose: () => {}, plans, wallet: WALLET, today: "2026-11-29", rate: { rate: "1500.00", day: "2026-11-29" }, savePlans: () => true, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(100_000_000), safeNow: null, safeAfterMove: () => null });

beforeEach(async () => {
  store.m.clear();
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
});

/** Two wrong tries are already kept; the goal sheet's Change them gets a wrong answer, which is the third. */
async function thirdWrongAnswerOnGoalSheet(): Promise<string> {
  writeTries(store, WALLET, 2);
  const el = componentNamed(sheets({ kind: "goal", isNew: false }), "GoalForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  let tree = render();
  (find(tree, (e) => e.type === "button" && text(e).endsWith("Change them"))!.props.onClick as () => void)();
  tree = render();
  const olds = all(tree).filter((e) => e.props.placeholder === "Current answer");
  const news = all(tree).filter((e) => e.props.placeholder === "Your answer");
  ["wrong one", "wrong two"].forEach((v, i) => (olds[i]!.props.onChange as (e: unknown) => void)(change(v)));
  ["lagos", "nokia"].forEach((v, i) => (news[i]!.props.onChange as (e: unknown) => void)(change(v)));
  tree = render();
  await (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  // The message itself (the alert under the current answers), not the sheet's other text, which names the Split page elsewhere.
  return text(find(render(), (e) => e.props.id === "e-gold")!);
}

describe("adversary d32: the goal sheet's pause message does not claim more than the pause does", () => {
  it("control: the Move sheet's paused text says early moves are paused from here, and the passkey still controls the money", () => {
    writeTries(store, WALLET, 3);
    const el = componentNamed(sheets({ kind: "move" }), "MoveForm")!;
    const words = text(mount(el.type as (p: unknown) => unknown, el.props)());
    expect(words).toContain("Paused for 24 hours");
    expect(words).toMatch(/taking money out early from here is paused/);
    expect(words).toMatch(SCOPED);
  });

  it("control: a wrong answer with tries left names the count, and the third one starts the pause", async () => {
    const words = await thirdWrongAnswerOnGoalSheet();
    expect(readTries(store, WALLET).pausedUntil).not.toBeNull();
    expect(words).toContain("paused for 24 hours");
    expect(words).toContain("Nothing changed.");
  });

  it("the third wrong answer on the goal sheet does not say taking money out early is paused without saying it is from here only", async () => {
    const words = await thirdWrongAnswerOnGoalSheet();
    // If it names the early move it says is paused, it must also say where (this page, the Money page's Move sheet) or
    // that the Split page still moves the pot. A message that only says the questions cannot be changed makes no such claim.
    if (/taking money out early/.test(words)) expect(words).toMatch(SCOPED);
    else expect(words).toMatch(/paused/);
  });
});

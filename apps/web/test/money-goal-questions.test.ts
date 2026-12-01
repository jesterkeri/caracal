// The goal sheet changes security questions already set only with their current answers (decisions row "Adversary
// d2"): a wrong answer counts as a try toward the 24-hour pause and changes nothing; the right ones replace the
// questions; a goal save this browser refuses writes no questions. The d2 test proves the pause holds; this covers
// the way through.
// Real: GoalForm (through MoneySheets and the d1 harness), lib/money/questions (real SHA-256). Faked: React's
// useState (slot list), the browser store (in memory).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import type { Plans } from "../src/lib/money/plans";
import { QLIST, answersMatch, makeQuestion, readQuestions, readTries, writeQuestions } from "../src/lib/money/questions";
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

const WALLET = "CWALLETGOALQUESTIONSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: BigInt(15_000_000_000), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;

beforeEach(async () => {
  store.m.clear();
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
});

async function changeWith(current: [string, string], fresh: [string, string], savePlans: (p: Plans) => boolean = () => true) {
  const sheets = MoneySheets({ open: { kind: "goal", isNew: false }, onClose: () => {}, plans, wallet: WALLET, today: "2026-11-29", rate: { rate: "1500.00", day: "2026-11-29" }, savePlans, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(0), safeNow: null, safeAfterMove: () => null });
  const el = componentNamed(sheets, "GoalForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  let tree = render();
  (find(tree, (e) => e.type === "button" && text(e).endsWith("Change them"))!.props.onClick as () => void)();
  tree = render();
  const olds = all(tree).filter((e) => e.props.placeholder === "Current answer");
  const news = all(tree).filter((e) => e.props.placeholder === "Your answer");
  expect([olds.length, news.length]).toEqual([2, 2]);
  current.forEach((v, i) => (olds[i]!.props.onChange as (e: unknown) => void)(change(v)));
  fresh.forEach((v, i) => (news[i]!.props.onChange as (e: unknown) => void)(change(v)));
  tree = render();
  await (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  return text(render());
}

describe("changing security questions on the goal sheet", () => {
  it("the right current answers replace them", async () => {
    await changeWith(["St Mary", " KANO "], ["lagos", "nokia"]);
    expect(await answersMatch(readQuestions(store, WALLET)!, ["lagos", "nokia"])).toBe(true);
    expect(readTries(store, WALLET).tries).toBe(0);
  });

  it("a wrong current answer changes nothing and counts as a try", async () => {
    const before = store.m.get(`caracal-goal-questions-v1:${WALLET}`);
    const words = await changeWith(["st mary", "abuja"], ["lagos", "nokia"]);
    expect(words).toContain("That does not match your current answers. 2 tries left. Nothing changed.");
    expect(store.m.get(`caracal-goal-questions-v1:${WALLET}`)).toBe(before);
    expect(readTries(store, WALLET).tries).toBe(1);
  });

  it("a goal save this browser refuses writes no new questions, even with the right answers", async () => {
    const before = store.m.get(`caracal-goal-questions-v1:${WALLET}`);
    await changeWith(["st mary", "kano"], ["lagos", "nokia"], () => false);
    expect(store.m.get(`caracal-goal-questions-v1:${WALLET}`)).toBe(before);
  });
});

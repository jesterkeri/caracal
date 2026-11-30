// Adversary d8 (1): the goal sheet saves the goal first and the security questions second. When the first save is kept
// but this browser refuses the questions (storage nearly full, the questions key refused), the sheet says "Katana is
// saved, but this browser did not keep your security questions. Try again." and stays open. It is still in "new goal"
// mode (`mode.isNew` is fixed when the sheet opens), so the Try again press builds ANOTHER goal with a new id and appends
// it: the person ends with two goals for the one they set (shares 50/50), and Safe to spend holds back both goals'
// monthly need, so a figure on screen is wrong and the plans changed twice for one decision.
//
// Promises: app/money/sheets.tsx comment "The goal first, then the questions, so a refused save changes nothing and a
// refused question write is named", and its message "Try again" (a retry must finish the save, not repeat it); decisions
// row "Adversary d4" (1) "a save must never land on a goal the person was not editing" (here: a goal that already
// exists is added again); task goals 1 and 3 (a figure on screen is wrong; plans silently changed).
// A fix keeps the saved goal's id for the retry (the sheet edits it, or only retries the questions) and passes this test.
//
// Real: GoalForm (through MoneySheets and the d1 harness), lib/money/plans (real writePlans/readPlans), lib/money/questions
// (real SHA-256 through Node's crypto). Faked: React's useState (slot list), the browser store (in memory, refusing the
// questions key when asked).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { EMPTY_PLANS, readPlans, writePlans, type Plans } from "../src/lib/money/plans";
import { readQuestions } from "../src/lib/money/questions";
import { all, change, componentNamed, find, mount, submit, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  const inner = memStore();
  const refuse = { questions: false };
  (globalThis as unknown as { __d8: unknown }).__d8 = refuse;
  return {
    browserStore: {
      m: inner.m,
      getItem: inner.getItem,
      removeItem: inner.removeItem,
      setItem: (k: string, v: string) => {
        if (refuse.questions && k.startsWith("caracal-goal-questions-v1:")) throw new Error("QuotaExceededError");
        inner.setItem(k, v);
      },
    },
  };
});

const WALLET = "CWALLETD8GOALRETRYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const store = (await import("../src/lib/auth/wallet-binding")).browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const refuse = (globalThis as unknown as { __d8: { questions: boolean } }).__d8;

beforeEach(() => {
  store.m.clear();
  refuse.questions = false;
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

/** The goal sheet as the Money page builds it, with savePlans writing to the (fake) browser store and the plans read back. */
function openGoalSheet() {
  let plans: Plans = EMPTY_PLANS;
  const savePlans = (next: Plans) => {
    if (!writePlans(store, WALLET, next)) return false;
    plans = next;
    return true;
  };
  const build = () => MoneySheets({ open: { kind: "goal", isNew: false }, onClose: () => {}, plans, wallet: WALLET, today: TODAY, rate: { rate: "1500.00", day: TODAY }, savePlans, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(0), safeNow: null, safeAfterMove: () => null });
  const el = componentNamed(build(), "GoalForm")!;
  const props = { ...el.props } as Record<string, unknown>;
  const render = mount(el.type as (p: unknown) => unknown, props);
  const press = async () => {
    props.plans = plans; // the page hands the sheet the plans it now holds
    await (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  };
  const fill = () => {
    const tree = render();
    (find(tree, (e) => e.props.id === "g-amt")!.props.onChange as (v: string) => void)("1000");
    (find(tree, (e) => e.type === "input" && e.props["aria-describedby"] === "e-gname")!.props.onChange as (e: unknown) => void)(change("Katana"));
    all(tree)
      .filter((e) => e.type === "input" && e.props.placeholder === "Your answer")
      .forEach((e, i) => (e.props.onChange as (e: unknown) => void)(change(["st mary", "kano"][i]!)));
  };
  return { render, press, fill, goals: () => (readPlans(store, WALLET) as { ok: true; plans: Plans }).plans.goals };
}

describe("adversary d8: the goal sheet's Try again after a refused questions write", () => {
  it("control: with the questions kept, one press saves exactly one goal and its questions", async () => {
    const sheet = openGoalSheet();
    sheet.fill();
    await sheet.press();
    expect(sheet.goals().map((g) => g.name)).toEqual(["Katana"]);
    expect(readQuestions(store, WALLET)).not.toBeNull();
  });

  it("the questions refused: the goal is saved once and Try again does not add it a second time", async () => {
    refuse.questions = true;
    const sheet = openGoalSheet();
    sheet.fill();
    await sheet.press();
    expect(text(sheet.render())).toContain("did not keep your security questions");
    expect(sheet.goals().map((g) => g.name)).toEqual(["Katana"]);
    // The person presses again, as the message says ("Try again"); storage still refuses the questions.
    await sheet.press();
    expect(sheet.goals().map((g) => g.name)).toEqual(["Katana"]);
  });
});

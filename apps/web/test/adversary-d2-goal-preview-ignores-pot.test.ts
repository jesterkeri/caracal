// Adversary d2 (3): the goal sheet tells a person with money already in the Goal pot that a new goal needs the whole
// target spread over the months, but the Savings tab, one tap later, says the target less what the pot holds.
//
// Promises: app/money/sheets.tsx GoalForm shows "That's N USDC a month" (the goal's monthly need, a figure that steers
// a saving decision); lib/money/math.ts goalQuota, "What a goal still needs each month: what is left to its target,
// over the months left", is what Savings and Safe to spend then use. GoalForm computes its own `have` from the goal
// being edited (`g ? pot * g.share / 100 : 0`), so a goal being added (g undefined) has `have` = 0 although saving
// it gives it its share of the pot at once (reshare: the first goal takes 100%).
//
// Real: GoalForm (through MoneySheets and the d1 harness), lib/money. Faked: React's useState (slot list) and the
// browser store (in memory, with security questions already set so Save needs no answers).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import { unitsText } from "../src/lib/money/format";
import { goalQuota } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { QLIST, makeQuestion, writeQuestions } from "../src/lib/money/questions";
import { change, componentNamed, find, mount, submit, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD2GOALPREVIEWAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const POT = BigInt(5_000_000_000); // 500 USDC in the Goal pot

const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;

beforeEach(async () => {
  store.m.clear();
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "a"), await makeQuestion(QLIST[1]!, "b")]);
});

/** Opens the goal sheet over `plans`, types a 1000 USDC target, and returns what it says and what Save writes. */
async function typeTarget(plans: Plans) {
  let saved: Plans | null = null;
  const sheets = MoneySheets({
    open: { kind: "goal", isNew: false },
    onClose: () => {},
    plans,
    wallet: WALLET,
    today: TODAY,
    rate: { rate: "1500.00", day: TODAY },
    savePlans: (p) => ((saved = p), true),
    toast: () => {},
    goalThisMonthUnits: BigInt(0), goalPotUnits: POT,
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, "GoalForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.props.id === "g-amt")!.props.onChange as (v: string) => void)("1000");
  (find(render(), (e) => e.props.className === "input" && e.props.autoComplete === "off")!.props.onChange as (e: unknown) => void)(change("Laptop"));
  const tree = render();
  const says = text(find(tree, (e) => e.type === "p" && e.props["aria-live"] === "polite" && e.props.className === "mo-out num")!);
  await (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  return { says, saved: saved as Plans | null };
}

describe("adversary d2: the goal sheet's monthly need is the one Savings shows", () => {
  it("control: editing a saved goal, the sheet's monthly need is goalQuota's", async () => {
    const goal = { id: "g1", name: "Laptop", target: BigInt(15_000_000_000), by: "2027-06-30", share: 100 };
    const r = await typeTarget({ ...EMPTY_PLANS, goals: [goal] });
    const g = r.saved!.goals[0]!;
    expect(g.target).toBe(BigInt(10_000_000_000));
    const month = unitsText(goalQuota(g, POT, TODAY)); // (1000 - 500) / 7 = 71.43
    expect(month).toBe("71.43");
    expect(r.says).toContain(`${month} USDC a month`);
  });

  it("setting the first goal, the sheet's monthly need counts the Goal pot the goal gets as saved", async () => {
    const r = await typeTarget(EMPTY_PLANS);
    const g = r.saved!.goals[0]!;
    expect(g.share).toBe(100);
    const month = unitsText(goalQuota(g, POT, TODAY)); // what Savings and Safe to spend use: 71.43
    expect(month).toBe("71.43");
    expect(r.says).toContain(`${month} USDC a month`); // the sheet says 142.86
  });
});

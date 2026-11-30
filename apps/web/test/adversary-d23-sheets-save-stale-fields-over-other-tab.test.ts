// Adversary d23: the bill, subscription and goal sheets, left open while another tab EDITS (not deletes) the same item,
// save every field they were opened with over the other tab's edit, with no refusal and no word.
//
// Tab A opens "Rent" (a bill), "Figma" (a subscription) or "Laptop" (a goal) to rename it. Tab B (same browser, same
// wallet, same localStorage) changes that item's amount or target; tab A's plans follow (the storage event, use-money.ts)
// and are handed to the open sheet as new props. Tab A presses Save: the form holds the amount or target it was opened
// with, so the other tab's change is gone from the saved plans.
//
// The sheets already refuse when the item was DELETED meanwhile, with the words "This was changed or deleted in another
// tab, so nothing changed here" (sheets.tsx, BillForm/SubForm save: `if (x.id && !b)`), but nothing compares the item
// as it is now with the item as it was when the sheet opened, so "changed" is promised and never checked. d16 proved and
// fixed the same family for the payer's kind-of-income sheet (it keeps the record as opened and saves nothing if it
// changed); the three sheets here were not given it.
//
// Promises: pass goal 3 "Plans are lost, half read, read as someone else's, or silently overwritten (including across
// tabs sharing localStorage...)"; docs/decisions.md d16 (1) "like the goal, bill and subscription sheets (d4, d6), it now
// keeps the client's record as it was at opening and saves nothing if another tab changed it since"; plans.ts header "A
// record that cannot be read is reported, never guessed at or silently replaced".
//
// Real: BillForm, SubForm, GoalForm (through MoneySheets and the d1 harness), lib/money/plans. Faked: React's useState
// (slot list), the browser store (in memory). Security questions are already set, so the goal sheet asks nothing.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { QLIST, makeQuestion, writeQuestions } from "../src/lib/money/questions";
import { change, componentNamed, find, mount, submit, type El } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD23SHEETSTALEFIELDSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const USDC = BigInt(10_000_000);

const base: Plans = {
  ...EMPTY_PLANS,
  bills: [{ id: "b1", name: "Rent", kobo: BigInt(5_000_000), every: "month", due: "2026-12-01" }],
  subs: [{ id: "s1", name: "Figma", cur: "usd", amount: BigInt(120) * USDC, every: "month", renew: "2026-12-05" }],
  goals: [{ id: "g1", name: "Laptop", target: BigInt(1500) * USDC, by: "2027-06-30", share: 100 }],
};
/** What tab B saved: the same three items, each with its amount or target changed. */
const otherTab: Plans = {
  ...base,
  bills: [{ ...base.bills[0]!, kobo: BigInt(6_000_000) }],
  subs: [{ ...base.subs[0]!, amount: BigInt(150) * USDC }],
  goals: [{ ...base.goals[0]!, target: BigInt(2000) * USDC }],
};

beforeEach(async () => {
  store.m.clear();
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
});

type Kind = "bill" | "sub" | "goal";
const FORM: Record<Kind, string> = { bill: "BillForm", sub: "SubForm", goal: "GoalForm" };

/** Opens the sheet on `plans`, renames the item, then (when `meanwhile` is set) hands the sheet tab B's plans, and presses Save. Returns what it asked to save. */
async function renameThenSave(kind: Kind, meanwhile: Plans | null): Promise<Plans | null> {
  let saved: Plans | null = null;
  const sheets = MoneySheets({
    open: kind === "goal" ? { kind: "goal", isNew: false } : { kind, id: kind === "bill" ? "b1" : "s1" },
    onClose: () => {},
    plans: base,
    wallet: WALLET,
    today: "2026-11-30",
    rate: { rate: "1500.00", day: "2026-11-30" },
    savePlans: (p) => {
      saved = p;
      return true;
    },
    toast: () => {},
    goalThisMonthUnits: BigInt(0),
    goalPotUnits: BigInt(0),
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, FORM[kind])!;
  const props = { ...el.props } as { plans: Plans };
  const render = mount(el.type as (p: unknown) => unknown, props);
  let tree = render();
  // The name box is the one plain text input (the amount is the AmountLine, the date has type="date").
  const nameBox = find(tree, (e: El) => e.type === "input" && e.props.className === "input" && e.props.type === undefined)!;
  (nameBox.props.onChange as (e: unknown) => void)(change(`${kind} renamed`));
  if (meanwhile) props.plans = meanwhile; // the storage event's new plans
  tree = render();
  await (find(tree, (e: El) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  return saved;
}

describe("adversary d23: a sheet does not save its stale fields over another tab's edit of the same item", () => {
  it("control: with no other tab, a rename of the bill saves the rename and keeps its amount", async () => {
    const saved = await renameThenSave("bill", null);
    expect(saved).not.toBeNull();
    expect(saved!.bills[0]!.name).toBe("bill renamed");
    expect(saved!.bills[0]!.kobo).toBe(BigInt(5_000_000));
  });

  it("another tab changed the bill's amount to 60,000.00: the rename does not put 50,000.00 back", async () => {
    const saved = await renameThenSave("bill", otherTab);
    // Either the save is refused (nothing saved, as for a deleted bill) or it keeps the other tab's amount.
    if (saved) expect(saved.bills[0]!.kobo).toBe(BigInt(6_000_000));
  });

  it("another tab changed the subscription's price to 150 USDC: the rename does not put 120 USDC back", async () => {
    const saved = await renameThenSave("sub", otherTab);
    if (saved) expect(saved.subs[0]!.amount).toBe(BigInt(150) * USDC);
  });

  it("another tab changed the goal's target to 2,000 USDC: the rename does not put 1,500 USDC back", async () => {
    const saved = await renameThenSave("goal", otherTab);
    if (saved) expect(saved.goals[0]!.target).toBe(BigInt(2000) * USDC);
  });
});

// Adversary d3 (1): the goal sheet and the subscription sheet accept a USDC amount of 14 or more whole digits, write it
// as the plans record, and read it back (so "saved" is true), but readPlans refuses any amount of more than 20 digits.
// A 14-digit USDC amount is 21 digits in smallest units, so the next page load finds the whole record "damaged": every
// goal, bill, subscription and payer label in this browser is refused and the only way forward is "Clear them and
// start again". Typing one extra zero in a target is enough.
//
// Promises: lib/money/plans.ts header, "A record that cannot be read is reported, never guessed at", and its reshare
// comment, "what readPlans requires, so a saved record always reads back" (the d1 finding 4 rule: what Caracal writes it
// must be able to read); decisions row "Adversary d1" (4), the same defect class for shares; goal 3 of the pass,
// "Plans are lost, half read".
// plans.ts INT = /^\d{1,20}$/ (reading) against format.ts unitsOf \d{1,15} whole digits + 7 decimals (writing, up to
// 22 digits), which GoalForm.save and SubForm.save use with no upper limit.
//
// Real: GoalForm and SubForm (through MoneySheets and the d1 harness), lib/money/plans (writePlans and readPlans on an
// in-memory store), lib/money/questions. Faked: React's useState (slot list), the browser store (in memory).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import { readPlans, writePlans, type Plans } from "../src/lib/money/plans";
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

const WALLET = "CWALLETD3PLANSREFUSEDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const rent = { id: "b1", name: "Rent", kobo: BigInt(60_000_000), every: "year" as const, due: "2027-01-01" };
const start: Plans = { goals: [], gi: 0, bills: [rent], subs: [], sources: {} };

beforeEach(() => {
  store.m.clear();
  expect(writePlans(store, WALLET, start)).toBe(true);
});

/** The sheet's own save path: the real writePlans on the browser store. */
const keep = (p: Plans) => writePlans(store, WALLET, p);

const sheets = (open: Parameters<typeof MoneySheets>[0]["open"]) =>
  MoneySheets({ open, onClose: () => {}, plans: start, wallet: WALLET, today: "2026-11-29", rate: { rate: "1500.00", day: "2026-11-29" }, savePlans: keep, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(0), safeNow: null, safeAfterMove: () => null });

/** Types the amount (the sheet's AmountLine), the two answers if asked, and a name, then presses the form's submit. */
async function submitWith(component: "GoalForm" | "SubForm", amount: string, answers: boolean) {
  const el = componentNamed(sheets(component === "GoalForm" ? { kind: "goal", isNew: false } : { kind: "sub", id: null }), component)!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  let tree = render();
  (componentNamed(tree, "AmountLine")!.props.onChange as (v: string) => void)(amount);
  tree = render();
  if (answers) all(tree).filter((e) => e.type === "input" && e.props.placeholder === "Your answer").forEach((e, i) => (e.props.onChange as (e: unknown) => void)(change(`answer ${i}`)));
  tree = render();
  // The name field has no placeholder: it is the only text input with className "input" and no placeholder.
  const name = all(tree).filter((e) => e.type === "input" && e.props.className === "input" && e.props.placeholder === undefined)[0]!;
  (name.props.onChange as (e: unknown) => void)(change("Studio"));
  tree = render();
  await (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
  return text(render());
}

describe("adversary d3: what the sheets save must read back", () => {
  it("control: a goal of 1,000 USDC is saved and the plans read back with it and the rent bill", async () => {
    await submitWith("GoalForm", "1000", true);
    const r = readPlans(store, WALLET);
    expect(r.ok).toBe(true);
    if (r.ok) expect([r.plans.goals.length, r.plans.bills.length]).toEqual([1, 1]);
  });

  it("a goal target of 10,000,000,000,000 USDC (14 digits) saves, and the next load still reads the plans", async () => {
    await submitWith("GoalForm", "10000000000000", true);
    // The record was kept (the sheet said "saved")...
    expect(JSON.parse(store.m.get(`caracal-money-v1:${WALLET}`)!).goals).toHaveLength(1);
    // ...so a reload must read it, not call the whole record damaged and lose the rent bill with it.
    const r = readPlans(store, WALLET);
    expect(r).toMatchObject({ ok: true });
  });

  it("a dollar subscription of 10,000,000,000,000 USDC (14 digits) saves, and the next load still reads the plans", async () => {
    await submitWith("SubForm", "10000000000000", false);
    expect(JSON.parse(store.m.get(`caracal-money-v1:${WALLET}`)!).subs).toHaveLength(1);
    expect(readPlans(store, WALLET)).toMatchObject({ ok: true });
  });
});

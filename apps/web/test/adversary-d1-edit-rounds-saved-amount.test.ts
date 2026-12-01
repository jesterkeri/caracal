// Adversary d1 (2): opening a saved subscription or goal and pressing Save, with nothing changed, replaces its amount.
//
// Promises: lib/money/plans.ts header, "A record that cannot be read is reported, never guessed at or silently
// replaced"; the person's plans must not be "silently replaced" (goal 3). The sheets accept up to 7 decimals of USDC
// (usdcOf -> unitsOf), so a subscription of 12.345 USDC or a goal of 1000.005 USDC is a valid saved plan. The edit
// form fills its amount box with unitsText(), which rounds half up to 2 decimals ("12.35", "1000.01"), so Save with
// no change writes a different amount, and Safe to spend and the goal's monthly need move with it.
//
// Real: SubForm and GoalForm (run as functions through the test harness), lib/money. Faked: React's useState (slot
// list) and the browser store (in memory, holding security questions made by the real makeQuestion).
import { describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import type { Goal, Sub } from "../src/lib/money/math";
import { type Plans } from "../src/lib/money/plans";
import { makeQuestion, writeQuestions } from "../src/lib/money/questions";
import { browserStore } from "@/lib/auth/wallet-binding";
import { componentNamed, find, mount, submit } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD1EDITROUNDINGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const sub = (amount: bigint): Sub => ({ id: "s1", name: "Figma", cur: "usd", amount, every: "month", renew: "2026-12-05" });
const goal = (target: bigint): Goal => ({ id: "g1", name: "Laptop", target, by: "2027-06-30", share: 100 });

/** Opens the sheet `open` on `plans`, presses Save with nothing changed, and returns what was saved. */
async function saveUntouched(open: { kind: "sub"; id: string } | { kind: "goal"; isNew: false }, plans: Plans): Promise<Plans | null> {
  let saved: Plans | null = null;
  const sheets = MoneySheets({
    open,
    onClose: () => {},
    plans,
    wallet: WALLET,
    today: "2026-11-29",
    rate: { rate: "1500.00", day: "2026-11-29" },
    savePlans: (p) => {
      saved = p;
      return true;
    },
    toast: () => {},
    goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(0),
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, open.kind === "sub" ? "SubForm" : "GoalForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  await (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => unknown)(submit());
  return saved;
}

describe("adversary d1: Save with nothing changed keeps the saved amount", () => {
  it("control: a subscription of a whole number of cents is saved as it was", async () => {
    const saved = await saveUntouched({ kind: "sub", id: "s1" }, { goals: [], gi: 0, bills: [], subs: [sub(BigInt(123_400_000))], sources: {} }); // 12.34 USDC
    expect(saved?.subs[0]?.amount).toBe(BigInt(123_400_000));
  });

  it("a subscription of 12.345 USDC is saved as 12.345 USDC", async () => {
    const saved = await saveUntouched({ kind: "sub", id: "s1" }, { goals: [], gi: 0, bills: [], subs: [sub(BigInt(123_450_000))], sources: {} });
    expect(saved?.subs[0]?.amount).toBe(BigInt(123_450_000)); // saved: 123500000 (12.35)
  });

  it("a goal of 1000.005 USDC is saved as 1000.005 USDC", async () => {
    writeQuestions(browserStore, WALLET, [await makeQuestion("City your mother was born in", "lagos"), await makeQuestion("Your first phone's brand", "nokia")]);
    const saved = await saveUntouched({ kind: "goal", isNew: false }, { goals: [goal(BigInt(10_000_050_000))], gi: 0, bills: [], subs: [], sources: {} });
    expect(saved?.goals[0]?.target).toBe(BigInt(10_000_050_000)); // saved: 10000100000 (1000.01)
  });
});

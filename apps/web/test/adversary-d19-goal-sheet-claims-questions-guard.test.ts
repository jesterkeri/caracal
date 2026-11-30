// Adversary d19 (1): the goal sheet still tells a person that taking money out of the Goal pot first needs their
// security questions, with no word that the Split page moves the pot without them.
//
// Promise: docs/decisions.md 2026-11-30 "Codex design R1" P2: "The Move sheet said early moves out of the Goal pot need
// the security questions, but the Split page moves the pot without them. The questions and the pause are now called
// what they are, a pause to think twice in this browser; the sheet says the passkey protects the money and that the
// Split page can move it too". The task brief: the questions are "a pause to think twice in this browser, not a
// protection ... (the sheet must say so, and must not claim more)". lib/money/questions.ts header: "The Split page (with
// the passkey) can still move the Goal pot, and the pages say so".
//
// The Move sheet was fixed. The goal sheet (app/money/sheets.tsx GoalForm, the "Flexible" option) still says "You can
// take money out before the date. First you answer your security questions and use your passkey." and its footnote says
// only that the questions are a pause and the passkey protects the money. Neither says the Split page can move the pot
// with no questions, so the sheet claims a guard the money does not have. codex-design-r1.test.ts missed it because its
// regex looks for "needs your security questions".
//
// Real: GoalForm and MoveForm (through MoneySheets and the d1 harness). Faked: React's useState (slot list) and the
// browser store (in memory, with security questions set by the real makeQuestion).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { QLIST, makeQuestion, writeQuestions } from "../src/lib/money/questions";
import { componentNamed, find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD19GOALSHEETCLAIMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;

const plans: Plans = { ...EMPTY_PLANS, goals: [{ id: "g1", name: "Laptop", target: BigInt(10_000_000_000), by: "2027-06-30", share: 100 }], gi: 0 };

beforeEach(async () => {
  store.m.clear();
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
  writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "a"), await makeQuestion(QLIST[1]!, "b")]);
});

/** What a sheet says, drawn the way the page draws it. */
function says(kind: "GoalForm" | "MoveForm") {
  const sheets = MoneySheets({
    open: kind === "GoalForm" ? { kind: "goal", isNew: false } : { kind: "move" },
    onClose: () => {},
    plans,
    wallet: WALLET,
    today: "2026-11-29",
    rate: { rate: "1500.00", day: "2026-11-29" },
    savePlans: () => true,
    toast: () => {},
    goalThisMonthUnits: BigInt(0),
    goalPotUnits: BigInt(1_000_000_000),
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, kind)!;
  return text(find(mount(el.type as (p: unknown) => unknown, el.props)(), (e) => e.type === "form")!);
}

describe("adversary d19: the goal sheet and the Split page", () => {
  it("control: the Move sheet says the passkey protects the money and the Split page can move it too", () => {
    const t = says("MoveForm");
    expect(t).toContain("Your passkey is what protects the money");
    expect(t).toContain("the Split page can move it too");
  });

  it("control: the goal sheet is drawn, with the Flexible option and the questions set", () => {
    const t = says("GoalForm");
    expect(t).toContain("Flexible");
    expect(t).toContain("Security questions are set");
    expect(t).toContain("Save goal");
  });

  it("a goal sheet that says money first needs the security questions also says the Split page can move it without them", () => {
    const t = says("GoalForm");
    const claimsAGuard = /first you answer your security questions/i.test(t);
    const admitsSplit = /split page/i.test(t);
    expect(claimsAGuard && !admitsSplit, `the goal sheet says: ${t}`).toBe(false);
  });
});

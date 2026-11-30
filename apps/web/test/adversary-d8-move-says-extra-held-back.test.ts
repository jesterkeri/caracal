// Adversary d8 (2): the Move to Spend sheet always says "Safe to spend goes up by about X, not the full Y. <goal> will then
// need more each month, and the extra is held back." even when the move leaves the goal needing nothing more (the Goal
// pot still covers the target after the move). Then X equals Y, nothing extra is held back, and the sentence states
// something false on a screen that is about to hand money to /split: "not the full" a figure that is the full figure.
//
// Promises: standing rule "a page never claims what it does not know" and task goal 5 ("a page states something false");
// decisions row "Adversary d7" (Move sheet text), which made the figure honest but left the explanation unconditional.
// A fix words the second sentence only when X is below Y (or drops it when they are equal) and passes this test.
//
// Real: MoveForm (through MoneySheets and the d1 harness), lib/money/math safeToSpend (the page's own figures).
// Faked: React's useState (slot list), the browser store (in memory), window.location.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { safeToSpend, type Goal } from "../src/lib/money/math";
import type { Plans } from "../src/lib/money/plans";
import { all, componentNamed, find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD8MOVEEXTRAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = "1500.00";
const usdc = (n: number) => BigInt(n) * BigInt(10_000_000);
const SPEND = usdc(50);
const POT = usdc(1000);

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

/** The Move sheet for a goal of `target` USDC and a Goal pot of 1000 USDC, with the amount typed as `amount`. */
function sheetText(target: number, amount: string) {
  const goal: Goal = { id: "g1", name: "Laptop", target: usdc(target), by: "2027-06-30", share: 100 };
  const plans: Plans = { goals: [goal], gi: 0, bills: [], subs: [], sources: {} };
  const safe = (spend: bigint, pot: bigint) => safeToSpend({ spendUnits: spend, goalPotUnits: pot, taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [goal], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY })!.safeKobo;
  const sheets = MoneySheets({ open: { kind: "move" }, onClose: () => {}, plans, wallet: WALLET, today: TODAY, rate: { rate: RATE, day: TODAY }, savePlans: () => true, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: POT, safeNow: safe(SPEND, POT), safeAfterMove: (v) => safe(SPEND + v, POT - v) });
  const el = componentNamed(sheets, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.props.id === "m-amt")!.props.onChange as (v: string) => void)(amount);
  const p = find(render(), (e) => e.type === "p" && text(e).includes("Safe to spend goes up by about"))!;
  // The two naira figures in the sentence, as kobo: what it goes up by, and the full amount moved.
  const kobos = all(p).filter((e) => typeof e.props.kobo === "bigint").map((e) => e.props.kobo as bigint);
  return { words: text(p), up: kobos[0]!, full: kobos[1]! };
}

describe("adversary d8: the Move sheet's explanation of what is held back", () => {
  it("control: a move that leaves the goal short says the extra is held back, and it is (up is below the full amount)", () => {
    const s = sheetText(950, "100"); // 1000 -> 900 USDC in the pot, the 950 target now needs about 7 USDC a month
    expect(s.up).toBeLessThan(s.full);
    expect(s.words).toContain("the extra is held back");
  });

  it("a move that leaves the goal needing nothing more does not say the extra is held back", () => {
    const s = sheetText(100, "100"); // 1000 -> 900 USDC in the pot, the 100 target is still covered
    expect(s.up).toBe(s.full); // nothing extra is held back: Safe to spend goes up by the full amount
    expect(s.words).not.toContain("the extra is held back");
    expect(s.words).not.toContain("not the full");
  });
});

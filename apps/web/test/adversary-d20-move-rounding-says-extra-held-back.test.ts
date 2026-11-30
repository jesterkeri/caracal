// Adversary d20 (1): the Move to Spend sheet says "Safe to spend goes up by about X, not the full Y. <goal> will then need
// more each month, and the extra is held back." whenever X < Y in kobo. X and Y are two roundings of the same money (the
// Spend pot with and without the move, and the move itself), so X can be one kobo below Y when the move changes nothing
// the goal needs. Then the sentence says the goal "will then need more each month" while its need is zero before and after.
//
// Promises: standing rule "a page never claims what it does not know" and task goal 5 ("a page states something false");
// decisions rows "Adversary d7" (a figure never shown going down from two roundings) and "Adversary d8" (the sentence about
// the extra held back is worded only when something extra is held back). d8 fixed the case where the roundings agree; this
// is the case where they differ by a kobo. A fix that decides "extra held back" from the goal's need (units), not from a
// kobo difference, passes this test.
//
// Real: MoveForm (through MoneySheets and the d1 harness), lib/money/math safeToSpend and goalMonth (the page's own figures).
// Faked: React's useState (slot list), the browser store (in memory), window.location.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { goalMonth, safeToSpend, type Goal } from "../src/lib/money/math";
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

const WALLET = "CWALLETD20MOVEROUNDINGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-30";
const RATE = "1500.00";
const usdc = (n: number) => BigInt(n) * BigInt(10_000_000);
/** A USDC amount typed as text ("55.5555573") to smallest units, exactly. */
const units = (t: string) => {
  const [w, f = ""] = t.split(".");
  return BigInt(w!) * BigInt(10_000_000) + BigInt(f.padEnd(7, "0"));
};

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

const GOAL: Goal = { id: "g1", name: "Laptop", target: usdc(10), by: "2027-06-30", share: 100 };

/** The Move sheet for a 10 USDC goal, a Goal pot of 200 USDC and the given Spend pot, with `amount` typed in. */
function sheet(spend: bigint, amount: string) {
  const pot = usdc(200);
  const plans: Plans = { goals: [GOAL], gi: 0, bills: [], subs: [], sources: {} };
  const safe = (s: bigint, p: bigint) => safeToSpend({ spendUnits: s, goalPotUnits: p, taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [GOAL], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY })!;
  const v = units(amount);
  const els = MoneySheets({ open: { kind: "move" }, onClose: () => {}, plans, wallet: WALLET, today: TODAY, rate: { rate: RATE, day: TODAY }, savePlans: () => true, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: pot, safeNow: safe(spend, pot).safeKobo, safeAfterMove: (m) => safe(spend + m, pot - m).safeKobo });
  const el = componentNamed(els, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.props.id === "m-amt")!.props.onChange as (x: string) => void)(amount);
  const p = find(render(), (e) => e.type === "p" && text(e).includes("Safe to spend goes up by about"))!;
  const kobos = all(p).filter((e) => typeof e.props.kobo === "bigint").map((e) => e.props.kobo as bigint);
  // What the goal needs each month, before and after the move: the pot still covers 10 USDC either way.
  const needBefore = goalMonth(GOAL, pot, BigInt(0), TODAY).quota;
  const needAfter = goalMonth(GOAL, pot - v, BigInt(0), TODAY).quota;
  return { words: text(p), up: kobos[0]!, full: kobos[1]!, needBefore, needAfter };
}

describe("adversary d20: the Move sheet's 'extra is held back' when two roundings differ by a kobo", () => {
  it("control: a round Spend pot and a round move leave the goal needing nothing, and the sheet does not say the extra is held back", () => {
    const s = sheet(usdc(50), "100");
    expect(s.needBefore).toBe(BigInt(0));
    expect(s.needAfter).toBe(BigInt(0));
    expect(s.up).toBe(s.full);
    expect(s.words).not.toContain("the extra is held back");
  });

  it("a Spend pot of 55.5555573 USDC and a move of 123.456792 USDC leave the goal needing nothing, so no extra is held back", () => {
    const s = sheet(units("55.5555573"), "123.456792");
    // The goal is covered before and after: nothing about the goal changes, so nothing extra can be held back.
    expect(s.needBefore).toBe(BigInt(0));
    expect(s.needAfter).toBe(BigInt(0));
    // The two kobo roundings differ by one kobo (the proof that the sentence is driven by a rounding, not by the goal).
    expect(s.full - s.up).toBe(BigInt(1));
    expect(s.words).not.toContain("the extra is held back");
    expect(s.words).not.toContain("will then need more each month");
  });
});

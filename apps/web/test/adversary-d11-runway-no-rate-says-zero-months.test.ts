// Adversary d11 (2): with no CBN rate, the Earnings tab's "If income stopped" card says "0.0 months" in its figure while its
// own line beside it says it cannot work the answer out ("Needs your pots and today's CBN rate"). The page states a length
// of time it does not know: a person with 1,000 USDC in Spend and a N100,000 a month rent is told their money lasts 0.0 months.
//
// Promises: standing rule "a page never claims what it does not know" and "real data or a clear error, never a placeholder";
// app/money/earnings-tab.tsx header (every figure is from the payments and pots read); d1 already made the same card refuse
// "0.0 months" when there is nothing to pay (earnings-tab.tsx `noNeed`), but `need === null` (no rate) still falls through to
// `monthsLeftOf.toFixed(1)` with monthsLeftOf = 0 (the `: 0` branch of its conditional). A fix shows no figure (or a dash) when
// need or the pots are unknown and passes this test.
//
// Real: EarningsTab (run as a function through the d1 harness), lib/money. Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import type { Bill } from "../src/lib/money/math";
import type { Plans } from "../src/lib/money/plans";
import { all, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const FROM = "GCLIENTD11RUNWAYNORATEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-29" };
const payment: EarningPayment = {
  id: "e1",
  txHash: "a".repeat(64),
  date: "2026-11-10",
  occurredAt: "2026-11-10T09:00:00Z",
  amount: "100.0000000",
  goal: "10.0000000",
  tax: "10.0000000",
  from: FROM,
  invoiceRef: "INV-1",
  rate: null,
};
const rent: Bill = { id: "b1", name: "Rent", kobo: BigInt(10_000_000), every: "month", due: "2026-12-01" }; // N100,000 a month
const plans: Plans = { goals: [], gi: 0, bills: [rent], subs: [], sources: {} };

/** The runway card's header (its name line and its figure) for a person with 1,000 USDC in Spend and this rent. */
function runwayHeader(rate: typeof RATE | null): string {
  const today = "2026-11-29";
  const pays = paysOf([payment]);
  const render = mount(EarningsTab, {
    today,
    rate,
    pays,
    payers: payersOf(pays, { [FROM]: { kind: "regular" as const } }, today),
    plans,
    spendUnits: BigInt(10_000_000_000),
    goalUnits: BigInt(0),
    complete: true,
    coverageFrom: "2026-01-01T00:00:00Z",
    onPayment: () => {},
    onSource: () => {},
    onWatch: () => {},
    okd: () => undefined,
  });
  const card = all(render()).find((e) => e.props.id === "runway");
  return text(card!.props.name) + " | " + text(card!.props.sub) + " | " + text(card!.props.amt);
}

describe("adversary d11: the runway card with and without a CBN rate", () => {
  it("control: with a rate, N1,500,000 against N100,000 a month lasts 15.0 months, in the figure and the line", () => {
    const h = runwayHeader(RATE);
    expect(h).toContain("About 15.0 months of bills");
    expect(h).toContain("15.0months");
  });

  it("with no CBN rate it does not state a length of time in its figure", () => {
    const h = runwayHeader(null);
    // The line beside it already says the answer needs the rate.
    expect(h).toContain("Needs your pots and today's CBN rate");
    expect(h).not.toMatch(/\d+\.\dmonths/);
  });
});

// Adversary d4 (3): the Savings tab says "Nothing saved yet. Your first payment puts its share in your Goal pot straight
// away." whenever the payments it could read include none for the Goal pot, even while the same tab's headline shows
// money saved in the Goal pot. The payments come from the RPC's history window (about 7 days, `complete: false`), so a
// wallet whose payments are older than that has a funded Goal pot and an empty list; so does a Goal pot topped up by a
// move from another pot. d2 (4) fixed the same kind of false "nothing yet" on Home and Spending; this tab was missed.
//
// Promise: app/money/page.tsx header, "nothing on the page is guessed" and the standing rule "a page never claims what
// it does not know"; docs/decisions.md d2 (4), "Home says it only when the whole history was read with no payment".
//
// Real: SavingsTab (run as a function through the d1 harness), lib/money. Faked: nothing but the harness.
import { describe, expect, it } from "vitest";
import { SavingsTab } from "../src/app/money/savings-tab";
import { paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import type { Plans } from "../src/lib/money/plans";
import { text } from "./adversary-d1-harness";

const TODAY = "2026-11-29";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: U(1500), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
const payment: EarningPayment = {
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date: "2026-11-27",
  occurredAt: "2026-11-27T10:00:00Z",
  amount: "100.0000000",
  goal: "20.0000000",
  tax: "10.0000000",
  from: "GPAYERD4SAVINGSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-1",
  rate: { rate: "1500.00", day: TODAY },
};

const words = (list: EarningPayment[], goalPot: bigint) =>
  text(
    SavingsTab({ today: TODAY, rate: "1500.00", plans, goalPotUnits: goalPot, goalThisMonthUnits: BigInt(0), monthReadFrom: null, taxBps: 1000, goalBps: 2000, pays: paysOf(list), onGoal: () => {}, onMove: () => {}, onPickGoal: () => {} }),
  );

describe("adversary d4: the Savings tab does not say nothing is saved while the Goal pot holds money", () => {
  it("control: with a payment for the Goal pot it lists it and does not say 'Nothing saved yet'", () => {
    const t = words([payment], U(20));
    expect(t).toContain("Added to your goal");
    expect(t).not.toContain("Nothing saved yet");
  });

  it("control: with an empty Goal pot and no payments, 'Nothing saved yet' is true", () => {
    expect(words([], BigInt(0))).toContain("Nothing saved yet");
  });

  it("a Goal pot of 50 USDC and no payment in the window: the tab does not also say 'Nothing saved yet'", () => {
    const t = words([], U(50));
    expect(t).toContain("50.00"); // the headline: 50.00 USDC (or its naira) saved toward the goal
    expect(t).not.toContain("Nothing saved yet");
  });
});

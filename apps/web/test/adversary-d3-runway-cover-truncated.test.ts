// Adversary d3 (5): the Earnings tab's "If income stopped" card states how much of the person's bills their regular
// income covers by cutting the ratio down to one decimal before turning it into a percent, so 99% reads "90%" (and
// 1.99 times reads "1.9 times", 0.99 months of bills "0.9 months").
//
// Promises: earnings-tab.tsx `cover = Number((kobo(left, rate) * 10n) / need) / 10` then
// `Math.round(cover * 100)%`: the percent is shown to the whole percent but worked out to the nearest 10% below; the
// pass's goal 1, "a figure on screen is wrong" (money math exact, rounded once).
//
// Real: EarningsTab (through the d1 harness), lib/money/derive, lib/money/math. Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { EarningsTab, type EarningsProps } from "../src/app/money/earnings-tab";
import { paysOf, payersOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import type { Plans } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const CLIENT = "GCLIENTD3COVERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const rate = { rate: "1500", day: TODAY };

const payment = (id: string, date: string, amount: string): EarningPayment => ({ id, txHash: `tx${id}`, date, occurredAt: `${date}T10:00:00Z`, amount, goal: "0.0000000", tax: "0.0000000", from: CLIENT, invoiceRef: `INV-${id}`, rate });

/** A regular client paying `usdc` USDC in each of October and November, against one monthly bill of `billKobo`. */
function runway(usdc: string, billKobo: number) {
  const pays = paysOf([payment("1", "2026-10-10", usdc), payment("2", "2026-11-10", usdc)]);
  const plans: Plans = { goals: [], gi: 0, bills: [{ id: "b1", name: "Rent", kobo: BigInt(billKobo), every: "month", due: "2026-12-01" }], subs: [], sources: {} };
  const props: EarningsProps & { okd: (from: string) => string | undefined } = {
    today: TODAY,
    rate,
    pays,
    payers: payersOf(pays, { [CLIENT]: { kind: "regular" } }, TODAY),
    plans,
    spendUnits: BigInt(500_000_000),
    goalUnits: BigInt(0),
    complete: true,
    coverageFrom: "2026-01-01T00:00:00Z",
    onPayment: () => {},
    onSource: () => {},
    onWatch: () => {},
    okd: () => undefined,
  };
  return text(mount(EarningsTab as unknown as (p: unknown) => unknown, props)());
}

describe("adversary d3: how much of the bills the regular income covers", () => {
  it("control: income of 50 USDC (₦75,000) against a ₦150,000 bill covers 50%", () => {
    expect(/That covers (\d+)% of your bills and subscriptions\./.exec(runway("50.0000000", 15_000_000))?.[1]).toBe("50");
  });

  it("income of 99 USDC (₦148,500) against a ₦150,000 bill covers 99%, not 90%", () => {
    const words = runway("99.0000000", 15_000_000);
    expect(/That covers (\d+)% of your bills and subscriptions\./.exec(words)?.[1]).toBe("99");
  });
});

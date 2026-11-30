// Adversary d13 (1): in the first week of a month the Earnings month card says "nothing since 28 Oct" (and
// "0.00 USDC since 28 Oct") while the list it is drawn from holds a payment dated 30 Oct.
//
// The payments route reads only what the RPC still keeps (about 7 days, lib/tax/chain-payments.ts "Coverage"), so in
// the first days of every month the window starts in the PREVIOUS month: `coverageFrom` is, say, 28 Oct on 3 Nov. The
// d12 fix (earnings-tab.tsx `prevKnown`) then switches the month card to "what arrived since the day Caracal can read
// from", but it still takes the figure from `nowT`, this month's total only. So with a 100 USDC payment on 30 Oct and
// nothing yet in November, the card reads "November, nothing since 28 Oct" and "0.00 USDC since 28 Oct": false, since
// 100 USDC arrived since 28 Oct. d12's own test only started the window inside the current month (24 Nov), where
// "since 24 Nov" and "this month" are the same thing.
//
// Promise: standing product rule "a page never claims what it does not know" (and states what is so); the d12 row in
// docs/decisions.md: "the card gives what arrived since the day Caracal can read from".
//
// Real: EarningsTab (run as a function through the d1 harness), lib/money/derive. Faked: React's useState.
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const FROM = "GPAYERD13PREVMONTHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const pay = (day: string, usdc: string, n: number): EarningPayment => ({
  id: `000000000000000000${n}-0000000001`,
  txHash: String(n).repeat(64),
  date: day,
  occurredAt: `${day}T10:00:00Z`,
  amount: `${usdc}.0000000`,
  goal: "0.0000000",
  tax: "0.0000000",
  from: FROM,
  invoiceRef: `INV-${n}`,
  rate: { rate: "1500.00", day },
});

function tab(today: string, coverageFrom: string, list: EarningPayment[]) {
  const pays = paysOf(list);
  return text(
    mount(EarningsTab, {
      today,
      rate: { rate: "1500.00", day: today },
      pays,
      payers: payersOf(pays, {}, today),
      plans: EMPTY_PLANS,
      spendUnits: BigInt(700_000_000),
      goalUnits: BigInt(0),
      complete: false,
      coverageFrom,
      onPayment: () => {},
      onSource: () => {},
      onWatch: () => {},
      okd: () => undefined,
    })(),
  );
}

describe("adversary d13: 'since <day>' on the month card counts everything since that day", () => {
  it("control: the window starts inside this month (24 Nov), so 'since 24 Nov' is this month's 100.00", () => {
    const t = tab("2026-11-30", "2026-11-24T00:00:00Z", [pay("2026-11-25", "100", 1)]);
    expect(t).toContain("100.00USDC since 24 Nov");
  });

  it("the window starts last month (28 Oct, read on 3 Nov): the card does not say 'nothing since 28 Oct' beside a 30 Oct payment", () => {
    const t = tab("2026-11-03", "2026-10-28T00:00:00Z", [pay("2026-10-30", "100", 2)]);
    // 100 USDC arrived on 30 Oct, after 28 Oct: "nothing since 28 Oct" is false.
    expect(t).not.toContain("nothing since 28 Oct");
    // Whatever figure the card puts before "since 28 Oct" must be what arrived since 28 Oct: 100.00, not 0.00.
    const m = /([\d,]+\.\d\d)USDC since 28 Oct/.exec(t);
    if (m) expect(m[1]).toBe("100.00");
  });
});

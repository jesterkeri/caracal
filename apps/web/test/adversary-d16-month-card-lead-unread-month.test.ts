// Adversary d16 (2): the Earnings month card says "Same as October" while the card's own headline says it cannot see
// October whole.
//
// The payments list holds only what the RPC still keeps (about 7 days). Early in a month the window starts in the
// PREVIOUS month: read on 3 Nov, from 28 Oct. d12 and d13 made the card say "100.00 USDC since 28 Oct" instead of
// comparing with October, and d12 (docs/decisions.md): "last month is now stated only when it was read whole". But the
// card's second line, `lead`, still compares each payer's partly-read October with November: a client who paid 100 on
// 30 Oct and 100 on 2 Nov (and, unseen, 900 more on 5 Oct) gives no difference, so the line says "Same as October".
//
// Promise: docs/decisions.md d12 (2) "last month is now stated only when it was read whole, otherwise the card gives
// what arrived since the day Caracal can read from", and the standing rule that a page never claims what it does not
// know.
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

const FROM = "GPAYERD16LEADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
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

function tab(today: string, coverageFrom: string, complete: boolean, list: EarningPayment[]) {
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
      complete,
      coverageFrom,
      onPayment: () => {},
      onSource: () => {},
      onWatch: () => {},
      okd: () => undefined,
    })(),
  );
}

describe("adversary d16: the month card does not compare with a month it could not read whole", () => {
  const list = [pay("2026-10-30", "100", 1), pay("2026-11-02", "100", 2)];

  it("control: the whole history was read (contract made in the window), so 'Same as October' is true", () => {
    const t = tab("2026-11-03", "2026-10-28T00:00:00Z", true, list);
    expect(t).toContain("Same as October");
  });

  it("only 28 Oct on is readable: the card does not say 'Same as October'", () => {
    const t = tab("2026-11-03", "2026-10-28T00:00:00Z", false, list);
    // The headline already says it is the amount "since 28 Oct", not a comparison with October.
    expect(t).toContain("USDC since 28 Oct");
    expect(t).not.toContain("Same as October");
  });
});

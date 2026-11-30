// Adversary d13 (3): with CBN's rate list unreadable the Earnings hero shows "Earned in 2026  N0.00" in naira (the
// default display) for a wallet that has been paid 100 USDC.
//
// The route answers `status: "ok"` with every payment's `rate: null` and `today: null` when CBN's list cannot be read
// (lib/money/earnings.ts: "Without CBN's list, no payment is valued; the page says so and shows USDC only."). Every
// payment then has `kobo === null` and `yearKobo` sums them as 0 (derive.ts `p.kobo ?? ZERO`), so the hero's naira
// face is the big figure "0.00" under "Earned in 2026" and the line "About N0.00 at each payment's CBN rate". The
// "1 of them could not be valued" note sits below in small type, and the USDC face is right. The Savings, Spending
// and Home cards all fall back to USDC when there is no rate (`r ? <Amt ...> : <USDC only>`); this one does not. A
// naira total of nothing is a figure the page does not know, shown as if it did.
//
// Promise: lib/money/earnings.ts header ("the page says so and shows USDC only"); standing product rule "a page never
// claims what it does not know"; "real data or a clear error, never a placeholder".
//
// Real: EarningsTab (run as a function through the d1 harness), lib/money/derive. Faked: React's useState.
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { all, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-30";
const FROM = "GPAYERD13NORATEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const payment = (rate: EarningPayment["rate"]): EarningPayment => ({
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date: "2026-11-25",
  occurredAt: "2026-11-25T10:00:00Z",
  amount: "100.0000000",
  goal: "20.0000000",
  tax: "10.0000000",
  from: FROM,
  invoiceRef: "INV-1",
  rate,
});

/** The words of the hero's naira face (the figure under "Earned in 2026"), and of its USDC face. */
function faces(rate: EarningPayment["rate"]) {
  const pays = paysOf([payment(rate)]);
  const tree = mount(EarningsTab, {
    today: TODAY,
    rate: rate ? { rate: rate.rate, day: TODAY } : null,
    pays,
    payers: payersOf(pays, {}, TODAY),
    plans: EMPTY_PLANS,
    spendUnits: BigInt(700_000_000),
    goalUnits: BigInt(200_000_000),
    complete: true,
    coverageFrom: "2026-01-01T00:00:00Z",
    onPayment: () => {},
    onSource: () => {},
    onWatch: () => {},
    okd: () => undefined,
  })();
  const hero = all(tree).find((e) => e.type === "span" && e.props.className === "iv-big num")!;
  const amt = all(hero).find((e) => "ngn" in e.props && "usdc" in e.props)!;
  return { ngn: text(amt.props.ngn), usdc: text(amt.props.usdc), all: text(tree) };
}

describe("adversary d13: the Earnings hero shows no naira total it could not work out", () => {
  it("control: with a CBN rate the naira face is the 100 USDC at 1,500 naira, 150,000.00", () => {
    const f = faces({ rate: "1500.00", day: "2026-11-25" });
    expect(f.ngn).toContain("150,000.00");
    expect(f.usdc).toContain("100.00");
  });

  it("control: with no CBN rate the page says the payment could not be valued, and the USDC face is right", () => {
    const f = faces(null);
    expect(f.all).toContain("1 of them could not be valued in naira");
    expect(f.usdc).toContain("100.00");
  });

  it("no CBN rate for the only payment: the naira face is not a 0.00 total", () => {
    const f = faces(null);
    // 100 USDC was received; a naira figure of 0.00 (and "About N0.00 at each payment's CBN rate") is not known to be so.
    expect(f.ngn).not.toMatch(/(^|[^\d.,])0\.00/);
  });
});

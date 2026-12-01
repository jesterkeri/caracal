// Adversary d12 (2): the Earnings tab says "November, up from nothing in October" (and charts October as zero) for a
// wallet whose October payments are older than the RPC's history window.
//
// The payments route reads only the events the RPC still keeps (about 7 days on testnet, lib/tax/chain-payments.ts
// header "Coverage"); `complete` is false when the contract is older than that, and the tab's own hero then says
// "Caracal can read payments from 24 Nov on. Earlier ones need a payment indexer." (earnings-tab.tsx). The month card
// beside it works out `prevT` from the same list, so with the window starting on 24 Nov, last month's total is 0 by
// construction and the card says "up from nothing in October" (and "+N USDC vs Oct", "Your average month ... above"),
// a claim about October that the page has just said it cannot read. The decisions row for d9/d10 names only
// "'Earned in 2026' can show 0 with a note" as left open; the month card has no note and states it as a fact.
//
// Promise: standing product rule "a page never claims what it does not know"; lib/money/earnings.ts header ("every
// payment the wallet's split contract recorded in the RPC's history window").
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

const TODAY = "2026-11-30";
const RATE = { rate: "1500.00", day: TODAY };
// One payment on 25 Nov, inside a window that starts on 24 Nov. October's payments (if any) are not in the list.
const payment: EarningPayment = {
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date: "2026-11-25",
  occurredAt: "2026-11-25T10:00:00Z",
  amount: "100.0000000",
  goal: "20.0000000",
  tax: "10.0000000",
  from: "GPAYERD12WINDOWAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-1",
  rate: RATE,
};

function tab(complete: boolean) {
  const pays = paysOf([payment]);
  const props = {
    today: TODAY,
    rate: RATE,
    pays,
    payers: payersOf(pays, {}, TODAY),
    plans: EMPTY_PLANS,
    spendUnits: BigInt(700_000_000),
    goalUnits: BigInt(200_000_000),
    complete,
    coverageFrom: "2026-11-24T00:00:00Z",
    onPayment: () => {},
    onSource: () => {},
    onWatch: () => {},
    okd: () => undefined,
  };
  return text(mount(EarningsTab, props)());
}

describe("adversary d12: the month card does not state what the unreadable part of history held", () => {
  it("control: the whole history was read, so 'up from nothing in October' is a fact", () => {
    expect(tab(true)).toContain("up from nothing in October");
  });

  it("control: with an incomplete history the tab itself says earlier payments cannot be read", () => {
    expect(tab(false)).toContain("Caracal can read payments from 24 Nov on");
  });

  it("an incomplete history: the month card does not say 'up from nothing in October'", () => {
    expect(tab(false)).not.toMatch(/up from nothing in October/);
  });
});

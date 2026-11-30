// Adversary d20 (2): the Earnings tab says "Nothing received yet" and "No money in yet" for a wallet whose payments are
// older than the RPC's history window, while the Spend pot it is given holds money.
//
// The payments route reads only the events the RPC still keeps (about 7 days on testnet, lib/tax/chain-payments.ts header
// "Coverage"): a split older than that window with no payment in the last 7 days reads as `status: "ok"`, `payments: []`,
// `complete: false` (lib/money/earnings.ts EarningsOutcome). Home's card and list were fixed for exactly this (decisions
// row "Adversary d12", test adversary-d12-home-no-payments-unreadable-history.test.ts) and Savings before it (d2/d3); the
// Earnings tab's own empty states were not: its summary line and its "By month" card still state that nothing came in.
//
// Promise: standing product rule "a page never claims what it does not know"; app/money/earnings-tab.tsx header ("Every
// figure is from the payments the split contract recorded") and its own `complete` handling elsewhere (seenSince,
// "Caracal can read payments from ... on"). A fix words the two empty states from what was read (as Home does) and passes.
//
// Real: EarningsTab (the d1 harness runs it as a function). Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

/** The Earnings tab for a wallet with 70 USDC in Spend and no payment in the part of its history that can be read. */
const earnings = (complete: boolean) =>
  text(
    mount(EarningsTab, {
      today: "2026-11-30",
      rate: { rate: "1500.00", day: "2026-11-30" },
      pays: [],
      payers: [],
      plans: EMPTY_PLANS,
      spendUnits: U(70),
      goalUnits: U(20),
      // The window starts on 23 Nov; the split contract is older than that, so nothing before it can be read.
      complete,
      coverageFrom: "2026-11-23T00:00:00Z",
      onPayment: () => {},
      onSource: () => {},
      onWatch: () => {},
      okd: () => undefined,
    })(),
  );

describe("adversary d20: the Earnings tab's empty states when only the last 7 days can be read", () => {
  it("control: the whole history was read and holds no payment, so the tab may say nothing came in", () => {
    const words = earnings(true);
    expect(words).toContain("Nothing received yet");
    expect(words).toContain("No money in yet");
  });

  it("control: with older payments unreadable, the tab does say from which day it can read", () => {
    expect(earnings(false)).toContain("Caracal can read payments from 23 Nov on");
  });

  it("older payments cannot be read (complete: false): the tab does not say nothing was received or that no money came in", () => {
    const words = earnings(false);
    expect(words).not.toContain("Nothing received yet");
    expect(words).not.toContain("No money in yet");
  });
});

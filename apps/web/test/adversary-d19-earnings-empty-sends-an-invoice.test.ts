// Adversary d19 (3): the Earnings tab of someone with no payments yet tells them to "Send an invoice", but this build has
// no page to send one from.
//
// Promise: components/app-nav.tsx header, "Only routes this build has are linked: Invoices lives on its feature branch
// and is added here when it is merged, so the frame never links to a page that answers 404"; app/home/page.tsx header,
// "Left out until invoices are merged: New invoice and the Unpaid invoices tab (each needs a page this branch does not
// have)"; standing rule: a page never claims what it does not know, and a first-time person (the case this message is
// for) is left with no way to do what it says.
//
// Real: EarningsTab (the d1 harness runs it as a function). Faked: React's useState (slot list). The control reads the
// file system for the invoice page the instruction would need.
import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const invoicePage = new URL("../src/app/invoices/page.tsx", import.meta.url);

const empty = () =>
  text(
    mount(EarningsTab, {
      today: "2026-11-30",
      rate: null,
      pays: [],
      payers: [],
      plans: EMPTY_PLANS,
      spendUnits: BigInt(0),
      goalUnits: BigInt(0),
      complete: true,
      coverageFrom: "2026-01-01T00:00:00Z",
      onPayment: () => {},
      onSource: () => {},
      onWatch: () => {},
      okd: () => undefined,
    })(),
  );

describe("adversary d19: the empty Earnings tab", () => {
  it("control: with no payments it says so", () => {
    expect(empty()).toContain("No money in yet");
  });

  // Changed control (disclosed, invoices merge 1 Dec): it said "this build has no invoice page", true until invoices were
  // merged. The build now has the page, so the defect test below holds either way; its assertion is unchanged.
  it("control: the invoice page this build links to exists", () => {
    expect(existsSync(invoicePage)).toBe(true);
  });

  it("does not tell a person to send an invoice when the build has no page to send one from", () => {
    const says = empty();
    expect(/send an invoice/i.test(says) && !existsSync(invoicePage), `the tab says: ${says}`).toBe(false);
  });
});

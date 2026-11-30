// Adversary d12 (1): Home says "No money in yet" and "No payments yet" for a wallet whose payments are older than the
// RPC's history window, on the same screen that shows money in the pots.
//
// The payments route can read only the events the RPC still keeps (about 7 days on testnet, lib/tax/chain-payments.ts
// header "Coverage"), and says so: `complete` is false unless the contract's creation is inside that window
// (lib/money/earnings.ts, EarningsOutcome). A wallet whose split is older than the window and which got no payment in
// the last 7 days therefore reads as `status: "ok"`, `payments: []`, `complete: false`, with money in its pots.
// Home's hero already knows this (`never` needs `outcome.complete`, d2), but the "Money in" card (`pays.length === 0`)
// says "No money in yet. Each payment you receive builds up here month by month." and the "Paid" list says "No payments
// yet. Payments into your split show here as they arrive." The same page shows 100 USDC in the pots and no note that
// older payments cannot be read. The Savings tab had the same fault and was fixed in d2/d3 ("No recent additions").
//
// Promise: standing product rule "a page never claims what it does not know"; app/money/page.tsx header ("nothing on
// the page is guessed"); app/home/page.tsx's own `never` comment ("only when the whole history was read").
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState and useMemo, the
// useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETD12HOMENOPAYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-30" };
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

function home(complete: boolean) {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD12", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    // No payment in the last 7 days: the window starts on 23 Nov, the contract is older than that.
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD12", payments: [], today: RATE, coverage: { fromLedger: 1, from: "2026-11-23T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return text(mount(HomePage as (p: unknown) => unknown, {})());
}

describe("adversary d12: Home does not say nothing came in when it can only read the last 7 days", () => {
  it("control: the whole history was read and holds no payment, so Home may say so", () => {
    const words = home(true);
    expect(words).toContain("No payments yet");
    expect(words).toContain("No money in yet");
  });

  it("control: the pots on this screen do hold money (the page itself shows 100 USDC across them)", () => {
    expect(home(false)).toContain("105,000.00"); // the Spend pot's 70 USDC at 1,500 naira
  });

  it("older payments cannot be read (complete: false): Home does not say 'No payments yet' or 'No money in yet'", () => {
    const words = home(false);
    expect(words).not.toContain("No payments yet");
    expect(words).not.toContain("No money in yet");
  });
});

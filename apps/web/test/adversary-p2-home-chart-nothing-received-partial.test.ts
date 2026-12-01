// Adversary p2 (1): Home's "Money in" card says "Nothing received yet" when it only read part of the history.
//
// The payments route reads only the events the RPC still keeps (lib/tax/chain-payments.ts "Coverage"); `complete` is
// false for any wallet whose split is older than that window. At 651a990 Home answered an empty list with "No payments
// since <day>. Caracal cannot read older ones yet." and never claimed nothing had arrived (adversary d12). The design
// port (docs/decisions.md, 1 Dec: "with an incomplete history Home said 'No payments yet' and 'No money in yet'; those
// headings now show only when the whole history was read") fixed the headings, but the chart toggle's always-visible
// summary line says "Nothing received yet" whenever the list is empty, whether or not the whole history was read.
//
// Promise: the 1 Dec rows of docs/decisions.md ("every state that existed ... partial payment history ... still shows what
// it showed"), the d12 row and app/home/page.tsx's own `never` comment ("only when the whole history was read").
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

const WALLET = "CWALLETP2HOMENOTHINGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-30" };
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

function home(complete: boolean) {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP2", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    // No payment in the window (from 23 Nov); the contract is older than that when `complete` is false.
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP2", payments: [], today: RATE, coverage: { fromLedger: 1, from: "2026-11-23T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return text(mount(HomePage as (p: unknown) => unknown, {})());
}

describe("adversary p2: Home's Money in summary does not say nothing was received when only the last 7 days were read", () => {
  it("control: the whole history was read and holds no payment, so Home may say so", () => {
    expect(home(true)).toContain("Nothing received yet");
  });

  it("control: a partial read still names the window (the text 651a990 showed)", () => {
    expect(home(false)).toContain("No payments since 23 Nov. Caracal cannot read older ones yet.");
  });

  it("incomplete history (complete: false): the chart summary does not say 'Nothing received yet'", () => {
    expect(home(false)).not.toContain("Nothing received yet");
  });
});

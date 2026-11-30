// Adversary d13 (2): Home's "Money in" card states a year total ("so far in 2026") and a comparison with last month
// ("down 100% on October") from the payments the RPC still keeps (about 7 days), with no word that older ones cannot
// be read, on the same page and the same list where d12 made the empty case say so.
//
// The payments route reads only the events the RPC still keeps (lib/tax/chain-payments.ts "Coverage"); `complete` is
// false for any wallet whose split is older than that, which is every real wallet after its first week. d12 (3) fixed
// the card only when the list is empty ("No payments since 24 Nov. Caracal cannot read older ones yet."). With one
// payment in the list the same card says "100.00 USDC so far in 2026, 1 payment": the year's total, as a fact, though
// Caracal read only from 24 Nov. And in the first week of a month the window starts in last month, so last month is
// half read: with a 100 USDC payment on 30 Oct and none yet in November the card says "0.00 USDC this month, down
// 100% on October" (October's real total is unknown; the Earnings tab, after d12, refuses to compare in that case).
//
// Promise: standing product rule "a page never claims what it does not know"; the d12 row in docs/decisions.md ("pages
// no longer speak of history past the RPC's window"); app/home/page.tsx's own `never` comment ("only when the whole
// history was read").
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState and useMemo, the
// useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown, today: "2026-11-30" }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => state.today, useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETD13HOMEMONEYINAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

/** One 100 USDC payment on `day`; the RPC window starts on `from`. */
function home(today: string, day: string, from: string, complete: boolean) {
  state.today = today;
  const rate = { rate: "1500.00", day: today };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD13", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: {
      kind: "read",
      outcome: {
        status: "ok",
        splitContract: "CSPLITD13",
        payments: [
          { id: "0000000000000000001-0000000001", txHash: "a".repeat(64), date: day, occurredAt: `${day}T10:00:00Z`, amount: "100.0000000", goal: "20.0000000", tax: "10.0000000", from: "GPAYERD13HOMEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", invoiceRef: "INV-1", rate },
        ],
        today: rate,
        coverage: { fromLedger: 1, from: `${from}T00:00:00Z`, toLedger: 2, to: `${today}T00:00:00Z` },
        complete,
      },
    },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return text(mount(HomePage as (p: unknown) => unknown, {})());
}

describe("adversary d13: Home's Money in card does not state a year or a last month it could not read", () => {
  it("control: the whole history was read, so 'so far in 2026' is the year", () => {
    expect(home("2026-11-30", "2026-11-25", "2026-11-24", true)).toContain("100.00 USDCso far in 2026, 1 payment");
  });

  it("incomplete history (window from 24 Nov): the year total names the day Caracal can read from", () => {
    const t = home("2026-11-30", "2026-11-25", "2026-11-24", false);
    // "so far in 2026" is only true for what was read: the card must say it was read from 24 Nov on.
    expect(t).toContain("24 Nov");
  });

  it("incomplete history (window from 28 Oct, read on 3 Nov): no 'down 100% on October' from a half-read October", () => {
    const t = home("2026-11-03", "2026-10-30", "2026-10-28", false);
    expect(t).not.toContain("on October");
  });
});

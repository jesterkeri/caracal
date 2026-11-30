// Adversary d22 (1): Home's "Money in" card says "up 0% on October" when this month equals last month exactly, and
// "up 0%" or "down 0%" for a change under 1%.
//
// Promise: standing product rule "a page never claims what it does not know" / a page must not state something false,
// and goal 1 of this pass (a month change on screen is wrong). The Earnings tab already words this case correctly since
// d1 ("same as last month", "under 1% up"; app/money/earnings-tab.tsx `monthChange`). app/home/page.tsx's "Money in"
// stat builds the same comparison as `${nowM.units >= prevM.units ? "up" : "down"} ${Number((|now - prev| * 100n) / prev)}% on <month>`:
// a whole-number truncation with no word for "same" or "under 1".
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState and useMemo, the useMoney
// hook (fixed state), today's date, the snackbar hook.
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

const WALLET = "CWALLETD22HOMEMONTHCHANGEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const FROM = "GPAYERD22HOMEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const pay = (day: string, amount: string, n: number) => ({
  id: `000000000000000000${n}-0000000001`,
  txHash: String(n).repeat(64),
  date: day,
  occurredAt: `${day}T10:00:00Z`,
  amount,
  goal: "0.0000000",
  tax: "0.0000000",
  from: FROM,
  invoiceRef: `INV-${n}`,
  rate: { rate: "1500.00", day },
});

/** Home's words with `oct` USDC paid on 20 Oct and `nov` USDC on 20 Nov (the whole history read), today 30 Nov. */
function home(oct: string, nov: string) {
  state.today = "2026-11-30";
  const rate = { rate: "1500.00", day: "2026-11-30" };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD22", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: {
      kind: "read",
      outcome: {
        status: "ok",
        splitContract: "CSPLITD22",
        payments: [pay("2026-10-20", oct, 1), pay("2026-11-20", nov, 2)],
        today: rate,
        coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" },
        complete: true,
      },
    },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return text(mount(HomePage as (p: unknown) => unknown, {})());
}

describe("adversary d22: Home's month-on-month change", () => {
  it("control: 100 USDC in October and 150 in November is up 50% on October", () => {
    expect(home("100.0000000", "150.0000000")).toContain("up 50% on October");
  });

  it("the same amount both months is not 'up 0% on October'", () => {
    const t = home("100.0000000", "100.0000000");
    expect(t).not.toContain("up 0% on October");
    expect(t).not.toContain("down 0% on October");
  });

  it("a rise of 0.5% is not '0%'", () => {
    const t = home("100.0000000", "100.5000000");
    expect(t).not.toContain("up 0% on October");
  });
});

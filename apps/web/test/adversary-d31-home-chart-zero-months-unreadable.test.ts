// Adversary d31 (1, Home): Home's "Money in" chart states 0.00 USDC for months Caracal could not read.
//
// Same defect as adversary-d31-chart-zero-months-unreadable.test.ts, on the Home page. d13 (2) made the card's two stat
// lines name the day Caracal can read from ("since 24 Nov") when the history is not whole, but the six bars and their
// description still list every one of the last six months, the unread ones as "0.00": "USDC received per month: Jun
// 0.00, Jul 0.00, Aug 0.00, Sep 0.00, Oct 0.00, Nov 100.00", and each bar's tooltip "Jun: 0.00 USDC".
//
// Promises: standing product rule "a page never claims what it does not know"; docs/decisions.md d12 (3) and d13 (2)
// ("Only months Caracal read whole are named as such").
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState and useMemo, the
// useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { all, mount } from "./adversary-d1-harness";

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

const WALLET = "CWALLETD31HOMECHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

/** One 100 USDC payment on 25 Nov 2026; the RPC window starts at `from`. Returns the chart's description and tooltips. */
function homeChart(complete: boolean, from: string) {
  state.today = "2026-11-30";
  const rate = { rate: "1500.00", day: "2026-11-30" };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD31", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: {
      kind: "read",
      outcome: {
        status: "ok",
        splitContract: "CSPLITD31",
        payments: [
          { id: "0000000000000000001-0000000001", txHash: "a".repeat(64), date: "2026-11-25", occurredAt: "2026-11-25T10:00:00Z", amount: "100.0000000", goal: "20.0000000", tax: "10.0000000", from: "GPAYERD31HOMEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", invoiceRef: "INV-1", rate },
        ],
        today: rate,
        coverage: { fromLedger: 1, from, toLedger: 2, to: "2026-11-30T00:00:00Z" },
        complete,
      },
    },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  const tree = mount(HomePage as (p: unknown) => unknown, {})();
  const bars = all(tree).find((e) => e.type === "div" && e.props.role === "img" && String(e.props["aria-label"]).startsWith("USDC received per month"))!;
  const titles = all(bars)
    .map((e) => e.props.title)
    .filter((t): t is string => typeof t === "string");
  return { label: String(bars.props["aria-label"]), titles };
}

describe("adversary d31: Home's Money in chart does not say a month it could not read received nothing", () => {
  it("control: with the whole history read, June to October are honestly 0.00", () => {
    const c = homeChart(true, "2026-01-01T00:00:00Z");
    expect(c.label).toContain("Jun 0.00");
    expect(c.label).toContain("Nov 100.00");
  });

  it("history readable only from 23 Nov: the chart's description does not state 0.00 for months before it", () => {
    const c = homeChart(false, "2026-11-23T09:00:00Z");
    expect(c.label).toContain("Nov 100.00");
    // June to October lie wholly before the first readable instant.
    expect(c.label).not.toMatch(/\b(Jun|Jul|Aug|Sep|Oct) 0\.00/);
  });

  it("history readable only from 23 Nov: no bar's tooltip says a month it could not read had 0.00 USDC", () => {
    const c = homeChart(false, "2026-11-23T09:00:00Z");
    expect(c.titles.filter((t) => /^(Jun|Jul|Aug|Sep|Oct): 0\.00 USDC/.test(t))).toEqual([]);
  });
});

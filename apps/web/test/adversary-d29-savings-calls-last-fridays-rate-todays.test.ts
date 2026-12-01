// Adversary d29 (2): the Savings tab's "Goal reached" line converts the goal at the latest CBN rate and calls it
// "today's rate", on every day CBN published none (weekends, holidays, and Monday before CBN's afternoon publication).
//
// The Money page's rate is `outcome.today` (lib/money/earnings.ts: "The latest rate CBN published on or before today
// (Lagos)", up to 10 days back, with its own day beside it). On a Sunday it is Friday's. app/money/page.tsx hands the
// Savings tab only the bare rate text (`rate?.rate`), dropping the day, and app/money/savings-tab.tsx (the reached hero)
// words the naira figure "About N at today's rate". The Spending tab, Home and a payment's sheet name the day and say
// "the latest CBN published" when it is not today's (spending-tab.tsx, sheets.tsx), so the same figure is described
// two ways: a Sunday Savings tab states Friday's rate as today's.
//
// Promise: docs/decisions.md 2026-11-29 (every conversion "at the latest CBN rate published on or before its day ...
// the rate's own day shown") and the standing rule "a page never claims what it does not know". A fix names the day or
// says "the latest CBN rate" and passes this test; the control (a rate published today) shows the reached line with a
// naira conversion, so it still passes after such a fix.
//
// Real: MoneyPage (run as a function through the d1 harness, to see what it hands the Savings tab) and SavingsTab,
// lib/money. Faked: React's useState and useMemo, the useMoney hook (fixed state), today's date, the snackbar hook,
// window.location (the #savings tab).
import { afterEach, describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { SavingsTab, type SavingsProps } from "../src/app/money/savings-tab";
import type { Plans } from "../src/lib/money/plans";
import { componentNamed, mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown, today: "" }));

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

afterEach(() => vi.unstubAllGlobals());

const WALLET = "CWALLETD29SAVINGSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const PLANS: Plans = { goals: [{ id: "g1", name: "Laptop", target: U(100), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };

/** The Savings tab as the Money page draws it, on `today`, with a CBN rate published on `rateDay`; its words. */
function savingsWords(today: string, rateDay: string): string {
  vi.stubGlobal("window", { location: { hash: "#savings", search: "" } });
  state.today = today;
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD29", ledger: 100, pots: { tax: U(10), goal: U(200), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD29", payments: [], today: { rate: "1387.8883", day: rateDay }, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-29T00:00:00Z" }, complete: true } },
    plans: { ok: true, plans: PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  const tree = mount(MoneyPage as (p: unknown) => unknown, {})();
  const tab = componentNamed(tree, "SavingsTab");
  if (!tab) throw new Error("the Money page did not draw the Savings tab");
  return text(SavingsTab(tab.props as unknown as SavingsProps));
}

describe("adversary d29: the Savings tab does not call an older CBN rate today's", () => {
  it("control: with a rate published today, the reached goal is converted to naira", () => {
    const t = savingsWords("2026-11-27", "2026-11-27");
    expect(t).toContain("Goal reached.");
    expect(t).toContain("About ");
  });

  it("on a Sunday, Friday's CBN rate is not described as today's rate", () => {
    // 29 Nov 2026 is a Sunday; CBN's latest rate is Friday 27 Nov's.
    const t = savingsWords("2026-11-29", "2026-11-27");
    expect(t).toContain("Goal reached.");
    expect(t).not.toContain("today's rate");
  });
});

// Adversary d27 (2): with no current tax estimate, Home and Money have no way to Cash out.
//
// The only two links to /cashout in the app are inside the branch that shows Safe to spend: the Spending tab's hero
// (app/money/spending-tab.tsx, `Cash out to naira`) and Home's Safe to spend card (app/home/page.tsx, `Cash out`).
// The app frame has no Cash out link (components/app-nav.tsx: "Cash out ... is reached from Money's Spending tab"), and
// no other page links to /cashout. Since Codex design R1 Safe to spend waits for a current tax estimate, and both heroes
// then show only "Needs a tax estimate" and an "Estimate your tax" button. The guided setup makes the tax step optional
// ("Skip for now"), so everyone who skipped it, and everyone whose estimate a later payment outdated, has no link to
// Cash out until they have run the Tax page again. /cashout itself never reads a tax estimate or Safe to spend
// (app/cashout/page.tsx), so the wait takes away an action it does not touch.
//
// Promise: app/money/spending-tab.tsx header ("Cash out to naira opens /cashout"), components/app-nav.tsx header (Cash out
// "is reached from Money's Spending tab"), docs/decisions.md 2026-11-30 Codex design R1 (Safe to spend waits: it names
// no change to Cash out) and the pass's goal 5 (a page "has no way forward"). A fix keeps the Cash out link out of the
// Safe to spend branch, and passes this test. The controls (a current estimate) show the link on both pages.
//
// Real: SpendingTab and HomePage (run as functions through the d1 harness), lib/money. Faked: React's useState and
// useMemo, the useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { SpendingTab, type SpendingProps } from "../src/app/money/spending-tab";
import { safeToSpend } from "../src/lib/money/math";
import { EMPTY_PLANS, taxWaitText, type TaxSeen } from "../src/lib/money/plans";
import { all, mount } from "./adversary-d1-harness";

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

const WALLET = "CWALLETD27CASHOUTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-30";
const RATE = { rate: "1500.00", day: TODAY };
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const SEEN: TaxSeen = { totalKobo: BigInt(0), asOf: "2026-11-30T08:00:00.000Z", through: "2026-11-30T08:00:00.000Z", taxYear: 2026 };

const cashOutLinks = (tree: unknown) => all(tree).filter((e) => e.type === "a" && e.props.href === "/cashout");

function home(taxSeen: TaxSeen | null) {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD27", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD27", payments: [], today: RATE, coverage: { fromLedger: 1, from: "2026-11-23T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen,
    savePlans: () => true,
    retry: () => {},
  };
  return mount(HomePage as (p: unknown) => unknown, {})();
}

function spending(withEstimate: boolean) {
  const safe = withEstimate ? safeToSpend({ spendUnits: U(70), goalPotUnits: U(20), taxPotUnits: U(10), goalThisMonthUnits: BigInt(0), goals: [], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: RATE.rate, today: TODAY }) : null;
  const props: SpendingProps = {
    today: TODAY,
    rate: RATE,
    plans: EMPTY_PLANS,
    spendUnits: U(70),
    safe,
    taxSeen: withEstimate ? SEEN : null,
    taxWait: withEstimate ? null : taxWaitText({ kind: "none" }, () => "30 Nov"),
    onBill: () => {},
    onSub: () => {},
  };
  return mount(SpendingTab as unknown as (p: unknown) => unknown, props)();
}

describe("adversary d27: Cash out is reachable whether or not Safe to spend can be shown", () => {
  it("control: Home with a current tax estimate links to /cashout", () => {
    expect(cashOutLinks(home(SEEN)).length).toBeGreaterThan(0);
  });

  it("control: the Spending tab with a current tax estimate links to /cashout", () => {
    expect(cashOutLinks(spending(true)).length).toBeGreaterThan(0);
  });

  it("Home with no tax estimate (the tax step skipped) still links to /cashout", () => {
    expect(cashOutLinks(home(null)).length).toBeGreaterThan(0);
  });

  it("the Spending tab with no tax estimate still links to /cashout", () => {
    expect(cashOutLinks(spending(false)).length).toBeGreaterThan(0);
  });
});

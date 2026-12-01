// Adversary p4 (Home port, 229cfa6 against 651a990): Home's "Money in" bars cannot tell a month with nothing from a month
// holding up to a quarter of the best month.
//
// 651a990 drew a month read whole as Math.max(4, share of the best month). The port draws Math.max(24, share) (app/home/page.tsx,
// the bar-col `--h`), so a month that received nothing and a month that received 10% of the best both stand at 24%. This is
// the same defect adversary p1 proved on the Earnings chart (floor 6% became 22%), which the 1 Dec decisions row fixed there;
// Home's chart kept the raised floor.
//
// Promise: docs/decisions.md 1 Dec ("Display only ... no number changed"; a chart bar is a figure shown) and the p1 row ("a
// month under a fifth of the best looked like an empty one; it is 6% again").
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState and useMemo, the useMoney
// hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { all, mount } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-29", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP4CHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = { rate: "1500.00", day: TODAY };

const pay = (n: number, date: string, usdc: string): EarningPayment => ({
  id: `000000000000000000${n}-0000000001`,
  txHash: String(n).repeat(64),
  date,
  occurredAt: `${date}T10:00:00Z`,
  amount: usdc,
  goal: "0.0000000",
  tax: "0.0000000",
  from: "GPAYERP4CHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "",
  rate: RATE,
});

function bars() {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP4", ledger: 100, pots: { tax: BigInt(0), goal: BigInt(0), spend: BigInt(1_000_000_000) }, config: { owner: WALLET, token: "CUSDC", taxBps: 0, goalBps: 0 } } },
    // November 100 USDC, October 10 USDC (10% of the best), the other four months nothing. The whole history was read.
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP4", payments: [pay(1, "2026-11-20", "100.0000000"), pay(2, "2026-10-20", "10.0000000")], today: RATE, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-29T00:00:00Z" }, complete: true } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  const tree = mount(HomePage as (p: unknown) => unknown, {})();
  const cols = all(tree).filter((e) => typeof e.props.className === "string" && (e.props.className as string).startsWith("bar-col"));
  const h = (e: (typeof cols)[number]) => Number(String((e.props.style as Record<string, string>)["--h"]).replace("%", ""));
  return cols.map((c) => ({ title: String(c.props.title), h: h(c) }));
}

describe("adversary p4: Home's chart draws an empty month lower than a month with 10% of the best", () => {
  const b = bars();

  it("control: six bars, October holds 10 USDC and September nothing", () => {
    expect(b).toHaveLength(6);
    expect(b[4]!.title).toContain("Oct: 10.00 USDC");
    expect(b[3]!.title).toContain("Sep: 0.00 USDC");
  });

  it("the bar for a month with nothing is shorter than the bar for a month with 10% of the best", () => {
    expect(b[3]!.h).toBeLessThan(b[4]!.h);
  });
});

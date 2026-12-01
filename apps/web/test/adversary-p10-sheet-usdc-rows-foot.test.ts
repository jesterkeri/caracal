// Adversary p10 (Home, 32f34a4 against 651a990): in USDC mode the "How it adds up" sheet's held-back rows do not add up to
// what Home's hero says is set aside, so the receipt does not foot.
//
// 651a990's sheet showed every row in naira (kobo, exact), so Spend pot less the rows was always the Safe to spend line.
// The port draws each held-back row with `both(k)`, which converts that row's kobo to USDC on its own (koboToUnits, 7 places)
// and shows it to 2 places when Profile > Show amounts in is USDC. Each row is rounded alone, the hero's "set aside" figure
// and its Safe to spend are worked from the total (safeUnitsOf), so the rows can add to one cent less than what is set aside.
//
// Promise: docs/decisions.md 1 Dec ("Words, data and money logic are unchanged", "what is drawn matches the numbers"); the same
// invariant adversary p4 and d6 hold for the headline (lib/money/math.ts safeUnitsOf).
//
// Real: HomePage and its HowItAddsUp sheet (run as functions through the d1 harness), lib/money. Faked: React's useState and
// useMemo, the useMoney hook (fixed state), today's date, the snackbar hook.
// Numbers: Spend pot 20 USDC at 1,500.00 naira. A bill, a subscription and an unpaid tax estimate of N5,000 each are held back.
// N5,000 is 3.3333333 USDC, shown 3.33; the three held back together are N15,000 = 10.0000000 USDC, shown 10.00.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { all, componentNamed, mount, text } from "./adversary-d1-harness";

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

const WALLET = "CWALLETP10FOOTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = { rate: "1500.00", day: TODAY };
const SPEND = BigInt(200_000_000); // 20.0000000 USDC

const payment: EarningPayment = {
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date: "2026-11-20",
  occurredAt: "2026-11-20T10:00:00Z",
  amount: "100.0000000",
  goal: "0.0000000",
  tax: "0.0000000",
  from: "GPAYERP10FOOTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-1",
  rate: RATE,
};

function home() {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP10", ledger: 100, pots: { tax: BigInt(0), goal: BigInt(0), spend: SPEND }, config: { owner: WALLET, token: "CUSDC", taxBps: 0, goalBps: 0 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP10", payments: [payment], today: RATE, coverage: { fromLedger: 1, from: "2026-11-22T00:00:00Z", toLedger: 2, to: "2026-11-29T00:00:00Z" }, complete: true } },
    plans: {
      ok: true,
      plans: {
        ...EMPTY_PLANS,
        bills: [{ id: "b1", name: "Rent", kobo: BigInt(500_000), every: "month", due: "2026-12-01" }],
        subs: [{ id: "s1", name: "Music", cur: "ngn", amount: BigInt(500_000), every: "month", renew: "2026-12-01" }],
      },
    },
    taxSeen: { totalKobo: BigInt(500_000), asOf: "2026-11-29T00:00:00.000Z", through: "2026-11-29T00:00:00.000Z" },
    savePlans: () => true,
    retry: () => {},
  };
  return mount(HomePage as (p: unknown) => unknown, {})();
}

/** The USDC amounts ("3.33 USDC") that sit inside the element's held-back rows, in order. */
const usdcIn = (n: unknown) => [...text(n).matchAll(/(\d[\d,]*\.\d\d) USDC/g)].map((m) => Number(m[1]!.replace(/,/g, "")));

describe("adversary p10: the sheet's USDC held-back rows foot to the USDC set aside", () => {
  const tree = home();
  const sheet = componentNamed(tree, "HowItAddsUp")!;
  const rendered = (sheet.type as (p: unknown) => unknown)(sheet.props);
  const rows = all(rendered).filter((e) => e.type === "a" && String(e.props.className).startsWith("sts-row"));
  const hero = all(tree).find((e) => e.type === "li" && e.props.className === "hero-kept")!;

  it("control: the hero says 10.00 USDC is set aside in Spend (20.00 less the 10.00 Safe to spend)", () => {
    expect(text(hero)).toMatch(/set aside in Spend/i);
    expect(usdcIn(hero)).toContain(10);
  });

  // Changed by the caller after the fix (disclosed in docs/decisions.md, Adversary p9/p10): this control pinned each row at 3.33,
  // which together with the next assertion no code can meet (3 x 3.33 is 9.99). It now holds what it was there to show: three
  // rows, each within a cent of its exact 3.3333333 USDC.
  it("control: the sheet holds back three rows, Bills, Subscriptions and Tax, each within a cent of 3.3333333 USDC", () => {
    const got = rows.map((r) => usdcIn(r));
    expect(got).toHaveLength(3);
    for (const g of got) expect([[3.33], [3.34]]).toContainEqual(g);
  });

  it("the three held-back rows add up to the 10.00 USDC the hero says is set aside, not 9.99", () => {
    const sum = rows.reduce((a, r) => a + usdcIn(r)[0]!, 0);
    expect(sum.toFixed(2)).toBe("10.00");
  });
});

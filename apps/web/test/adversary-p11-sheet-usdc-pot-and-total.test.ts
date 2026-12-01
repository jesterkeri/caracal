// Adversary p11 (Home, 975dec1 against 651a990): with Show amounts in set to USDC, the "How it adds up" receipt mixes currencies.
//
// 651a990's receipt was naira from top to bottom, so Spend pot less the rows was the Safe to spend line. The port draws each
// held-back row with `both(k, i)` (an <Amt>: naira, or USDC when <html data-cur="usdc">, lib/money/math.ts footedUnits since
// p10), but the Spend pot row and the Safe to spend total row still draw plain <N kobo>, naira only (home/page.tsx, HowItAddsUp).
// In USDC the column reads "N30,000.00", "-3.33 USDC", "-3.33 USDC", "-3.34 USDC", "N15,000.00": the rows no longer sit under a
// total in their own currency, the total contradicts the sheet's own headline (10.00 USDC above, N15,000.00 below), and nothing
// on the receipt adds up in the currency the person chose.
//
// Promise: docs/decisions.md 1 Dec ("amounts shown in USDC add up to the totals they sit under"; p10 row: "In USDC ... the rows
// are the steps between running totals rounded to the cent, so they always add to the set-aside figure").
//
// Real: HomePage and its HowItAddsUp sheet (run as functions through the d1 harness), lib/money. Faked: React's useState and
// useMemo, the useMoney hook (fixed state), today's date, the snackbar hook. Same state as adversary-p10-sheet-usdc-rows-foot:
// Spend pot 20 USDC at 1,500.00 naira; a bill, a subscription and an unpaid tax estimate of N5,000 each held back.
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

const WALLET = "CWALLETP11POTTOTALAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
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
  from: "GPAYERP11POTTOTALAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-1",
  rate: RATE,
};

function home() {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP11", ledger: 100, pots: { tax: BigInt(0), goal: BigInt(0), spend: SPEND }, config: { owner: WALLET, token: "CUSDC", taxBps: 0, goalBps: 0 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP11", payments: [payment], today: RATE, coverage: { fromLedger: 1, from: "2026-11-22T00:00:00Z", toLedger: 2, to: "2026-11-29T00:00:00Z" }, complete: true } },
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

describe("adversary p11: the sheet's Spend pot and Safe to spend rows are drawn in both currencies, like the rows between them", () => {
  const tree = home();
  const sheet = componentNamed(tree, "HowItAddsUp")!;
  const rendered = (sheet.type as (p: unknown) => unknown)(sheet.props);
  const els = all(rendered);
  const rowsHeld = els.filter((e) => e.type === "a" && String(e.props.className).startsWith("sts-row"));
  const potRow = els.find((e) => e.type === "div" && String(e.props.className).includes("sts-pot"))!;
  const totalRow = els.find((e) => e.type === "div" && String(e.props.className).includes("sts-total"))!;
  const amtIn = (n: unknown) => all(n).filter((e) => typeof e.type === "function" && (e.type as { name: string }).name === "Amt");

  it("control: each of the three held-back rows is an Amt (naira, or USDC when the person chose USDC)", () => {
    expect(rowsHeld).toHaveLength(3);
    for (const r of rowsHeld) expect(amtIn(r).length).toBeGreaterThan(0);
  });

  it("the Spend pot row has a USDC figure for the person who chose USDC", () => {
    expect(amtIn(potRow).length).toBeGreaterThan(0);
  });

  it("the Safe to spend row has a USDC figure for the person who chose USDC, the same 10.00 USDC the sheet's headline gives", () => {
    const a = amtIn(totalRow);
    expect(a.length).toBeGreaterThan(0);
    expect(text(a[0]!.props.usdc)).toBe("10.00 USDC");
  });
});

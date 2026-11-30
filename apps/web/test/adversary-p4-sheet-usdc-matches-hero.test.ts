// Adversary p4 (Home port, 229cfa6 against 651a990): the "How it adds up" sheet now states Safe to spend in USDC a
// second way, and it disagrees with the hero.
//
// 651a990's sheet showed naira only. The port's sheet shows each amount in both currencies (`both`, app/home/page.tsx),
// and its Safe to spend line, `sts-sub`, converts the naira figure back to USDC with koboToUnits. Naira is kept in kobo
// (2 decimals) and USDC in 7, so that round trip is not the pot: lib/money/math.ts safeUnitsOf exists "so with nothing
// held back it is exactly the pot, never a cent off from converting kobo back (adversary d6)", and the hero uses it.
// So with nothing held back the hero says the whole Spend pot and the sheet opened from it says a different USDC amount.
//
// Promise: docs/decisions.md 1 Dec ("Words, data and money logic are unchanged") and the d6 invariant in lib/money/math.ts.
//
// Real: HomePage and its HowItAddsUp sheet (run as functions through the d1 harness), lib/money. Faked: React's
// useState and useMemo, the useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { componentNamed, mount, text } from "./adversary-d1-harness";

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

const WALLET = "CWALLETP4SHEETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = { rate: "1500.00", day: TODAY };
// 10.0049999 USDC in the Spend pot (shown "10.00"): at 1,500.00 naira that is N15,007.49985 and rounds to 1500750 kobo,
// which converts back to exactly 10.0050000 USDC (shown "10.01").
const SPEND = BigInt(100_049_999);

const payment: EarningPayment = {
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date: "2026-11-20",
  occurredAt: "2026-11-20T10:00:00Z",
  amount: "100.0000000",
  goal: "0.0000000",
  tax: "0.0000000",
  from: "GPAYERP4SHEETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-1",
  rate: RATE,
};

function home() {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP4", ledger: 100, pots: { tax: BigInt(0), goal: BigInt(0), spend: SPEND }, config: { owner: WALLET, token: "CUSDC", taxBps: 0, goalBps: 0 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP4", payments: [payment], today: RATE, coverage: { fromLedger: 1, from: "2026-11-22T00:00:00Z", toLedger: 2, to: "2026-11-29T00:00:00Z" }, complete: true } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: { totalKobo: BigInt(0), asOf: "2026-11-29T00:00:00.000Z", through: "2026-11-29T00:00:00.000Z" },
    savePlans: () => true,
    retry: () => {},
  };
  return mount(HomePage as (p: unknown) => unknown, {})();
}

describe("adversary p4: the How it adds up sheet gives the same USDC Safe to spend as Home's hero", () => {
  const tree = home();
  const heroWords = text(tree);
  const sheet = componentNamed(tree, "HowItAddsUp")!;
  const sheetWords = text((sheet.type as (p: unknown) => unknown)(sheet.props));

  it("control: with nothing held back the hero's USDC Safe to spend is the whole Spend pot, 10.00", () => {
    expect(heroWords).toContain("10.00 USDC at 1500.00");
    expect(heroWords).not.toContain("10.01");
  });

  it("control: the sheet's own Spend pot line says 10.00 USDC", () => {
    expect(sheetWords).toContain("Spend pot10.00 USDC");
  });

  it("the sheet's Safe to spend, with nothing held back, is not a different USDC amount (10.01) from the pot's 10.00", () => {
    expect(sheetWords).not.toContain("10.01");
  });
});

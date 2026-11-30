// Adversary d2 (4): Home, and the Spending tab, state two things that are false for odd but possible data.
//
//  (a) Zero pots after payments. A person who has been paid and then withdrawn every pot to their wallet (the split
//      page's Withdraw) has all three pots at 0. Home says "Nothing has arrived in your split yet. Your first payment
//      starts your pots." (app/home/page.tsx, `empty = tax + goal + spend === 0`) and the Spending tab says "Your Spend
//      pot is empty until your first payment arrives" (spending-tab.tsx, `empty = spendUnits === 0`), while the same
//      page lists the payments that arrived. Promise: app/money/page.tsx header, "nothing on the page is guessed".
//  (b) Held back more than the Spend pot has. Home's Safe to spend says "N set aside in Spend for bills", with N the
//      whole of what the bills and goals hold back (`safe.heldKobo`), even when that is more than the Spend pot
//      holds, which cannot be set aside in it. The Money page's own "How it's worked out" says "Spend minus
//      (spend - safe) held back", never more than the pot.
//
// Real: HomePage and SpendingTab (run as functions through the d1 harness), lib/money. Faked: React's useState (slot
// list) and useMemo, the useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { SpendingTab } from "../src/app/money/spending-tab";
import { paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { safeToSpend } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { all, mount, text } from "./adversary-d1-harness";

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

const WALLET = "CWALLETD2HOMEFALSEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const RATE = { rate: "1500.00", day: TODAY };
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

const payment: EarningPayment = {
  id: "0000000000000000001-0000000001",
  txHash: "a".repeat(64),
  date: "2026-11-20",
  occurredAt: "2026-11-20T10:00:00Z",
  amount: "100.0000000",
  goal: "20.0000000",
  tax: "10.0000000",
  from: "GPAYERD2HOMEFALSEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-1",
  rate: RATE,
};

function home(pots: { tax: bigint; goal: bigint; spend: bigint }, plans: Plans) {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD2", ledger: 100, pots, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD2", payments: [payment], today: RATE, coverage: { fromLedger: 1, from: "2026-11-22T00:00:00Z", toLedger: 2, to: "2026-11-29T00:00:00Z" }, complete: true } },
    plans: { ok: true, plans },
    // A current tax estimate: since Codex design R1, Home shows Safe to spend (and what is set aside) only with one.
    taxSeen: { totalKobo: BigInt(0), asOf: "2026-11-29T00:00:00.000Z", through: "2026-11-29T00:00:00.000Z" },
    savePlans: () => true,
    retry: () => {},
  };
  return mount(HomePage as (p: unknown) => unknown, {})();
}

const bill = (kobo: number): Plans => ({ ...EMPTY_PLANS, bills: [{ id: "b1", name: "Rent", kobo: BigInt(kobo), every: "month", due: "2026-12-01" }] });

describe("adversary d2: Home and Spending say only what is so", () => {
  it("control: a pot with money in it does not get the 'nothing has arrived' line", () => {
    const words = text(home({ tax: U(10), goal: U(20), spend: U(70) }, EMPTY_PLANS));
    expect(words).not.toContain("Nothing has arrived in your split yet");
  });

  it("Home: all pots at zero after a payment was received does not say nothing has arrived", () => {
    const tree = home({ tax: BigInt(0), goal: BigInt(0), spend: BigInt(0) }, EMPTY_PLANS);
    expect(text(tree)).toContain("INV-1"); // the payment that arrived is listed on the same page
    expect(text(tree)).not.toContain("Nothing has arrived in your split yet");
  });

  it("Spending: a Spend pot at zero after payments does not say it is empty until the first payment", () => {
    const pays = paysOf([payment]);
    const safe = safeToSpend({ spendUnits: BigInt(0), goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [], subs: [], taxEstimateKobo: BigInt(0), rate: RATE.rate, today: TODAY });
    expect(pays).toHaveLength(1);
    const tree = mount(SpendingTab, { today: TODAY, rate: RATE, plans: EMPTY_PLANS, spendUnits: BigInt(0), safe, taxSeen: null, onBill: () => {}, onSub: () => {} })();
    expect(text(tree)).not.toContain("until your first payment arrives");
  });

  it("control: bills inside the Spend pot are shown as set aside, no more than the pot holds", () => {
    const tree = home({ tax: U(10), goal: U(20), spend: U(70) }, bill(5_000_000)); // 50,000 naira a month; the pot is 105,000
    const stat = all(tree).find((e) => e.type === "span" && e.props.className === "mo-stat" && text(e).includes("set aside in Spend"))!;
    const kobo = all(stat).find((e) => typeof e.props.kobo === "bigint")!.props.kobo as bigint;
    expect(kobo).toBe(BigInt(5_000_000));
  });

  it("Home: what it says is set aside in Spend is never more than the Spend pot holds", () => {
    const spendKobo = BigInt(150_000); // 1 USDC at 1,500
    const tree = home({ tax: BigInt(0), goal: BigInt(0), spend: U(1) }, bill(100_000_000)); // a 1,000,000 naira bill
    const stat = all(tree).find((e) => e.type === "span" && e.props.className === "mo-stat" && text(e).includes("set aside in Spend"))!;
    const kobo = all(stat).find((e) => typeof e.props.kobo === "bigint")!.props.kobo as bigint;
    expect(kobo <= spendKobo).toBe(true); // says 1,000,000 naira is set aside in a 1,500 naira pot
  });
});

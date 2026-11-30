// Adversary d12 (4): Home says "N0.00 set aside in Spend for bills" when the Spend pot is empty.
//
// Home's Safe to spend card writes "<kept> set aside in Spend for <forWhat>" whenever bills, subscriptions, tax or goals
// hold something back (`forWhat` is non-empty), with `kept = safe.spendKobo - safe.safeKobo` (d2 capped it at the pot).
// With the Spend pot at 0 and money only in the Goal pot (so `empty`, "all three pots at 0", is false), `kept` is 0 and
// the card says "N0.00 set aside in Spend for bills": nothing is set aside, because there is nothing in Spend to set
// aside from. d2 fixed the amount being more than the pot, not the statement being made at all.
//
// Promise: standing product rule "a page never claims what it does not know" (and states what is so); the card's own
// words "set aside in Spend" (app/home/page.tsx), and the Money page's "Held back money stays in your Spend pot".
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState and useMemo, the
// useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { all, mount, text } from "./adversary-d1-harness";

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

const WALLET = "CWALLETD12ZEROSETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-30" };
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rent: Plans = { ...EMPTY_PLANS, bills: [{ id: "b1", name: "Rent", kobo: BigInt(5_000_000), every: "month", due: "2026-12-01" }] };

function home(spend: number) {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD12", ledger: 100, pots: { tax: BigInt(0), goal: U(20), spend: U(spend) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD12", payments: [], today: RATE, coverage: { fromLedger: 1, from: "2026-11-23T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
    plans: { ok: true, plans: rent },
    // A current tax estimate: since Codex design R1, Home shows Safe to spend (and what is set aside) only with one.
    taxSeen: { totalKobo: BigInt(0), asOf: "2026-11-30T08:00:00.000Z", through: "2026-11-30T08:00:00.000Z" },
    savePlans: () => true,
    retry: () => {},
  };
  return mount(HomePage as (p: unknown) => unknown, {})();
}

describe("adversary d12: Home says money is set aside only when some is", () => {
  it("control: a Spend pot that holds the rent says 50,000 naira is set aside for bills", () => {
    const tree = home(70);
    const stat = all(tree).find((e) => e.type === "span" && e.props.className === "mo-stat" && text(e).includes("set aside in Spend"))!;
    expect(all(stat).find((e) => typeof e.props.kobo === "bigint")!.props.kobo).toBe(BigInt(5_000_000));
  });

  it("an empty Spend pot (money only in Goal): Home does not say anything is 'set aside in Spend'", () => {
    expect(text(home(0))).not.toContain("set aside in Spend");
  });
});

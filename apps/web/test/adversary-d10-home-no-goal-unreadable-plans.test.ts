// Adversary d10 (2): Home says "No goal yet." when the plans saved in this browser could not be read.
//
// Promise: standing product rule "a page never claims what it does not know", and app/home/page.tsx's own Safe to
// spend card, which says "The plans saved in this browser could not be read. Open Money to see why." for the same
// state. With unreadable plans (damaged, or storage blocked) Home draws `p = EMPTY_PLANS`, so the Goal pot's card
// reads `goal === undefined` and says "No goal yet. Set a goal", although a goal may well be saved: the page does not
// know. The d9 fix covered the Money page only.
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState (slot list) and
// useMemo, the useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS, type PlansRead } from "../src/lib/money/plans";
import { mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good morning" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETD10HOMEUNREADABLEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-30" };
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);

function home(plans: PlansRead) {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITD10", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD10", payments: [], today: RATE, coverage: { fromLedger: 1, from: "2026-11-22T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
    plans,
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return text(mount(HomePage as (p: unknown) => unknown, {})());
}

describe("adversary d10: Home does not say there is no goal when it could not read the plans", () => {
  it("control: readable plans with no goal say so", () => {
    expect(home({ ok: true, plans: EMPTY_PLANS })).toContain("No goal yet");
  });

  it("control: readable plans with a goal name it, and the Safe to spend card owns up to unreadable plans", () => {
    const goal = { id: "g1", name: "Laptop", target: U(1000), by: "2027-06-30", share: 100 };
    expect(home({ ok: true, plans: { ...EMPTY_PLANS, goals: [goal] } })).toContain("Laptop");
    expect(home({ ok: false, reason: "unreadable" })).toContain("The plans saved in this browser could not be read");
  });

  it("damaged plans: the Goal pot card does not say 'No goal yet'", () => {
    expect(home({ ok: false, reason: "unreadable" })).not.toContain("No goal yet");
  });

  it("blocked storage: the Goal pot card does not say 'No goal yet'", () => {
    expect(home({ ok: false, reason: "blocked" })).not.toContain("No goal yet");
  });
});

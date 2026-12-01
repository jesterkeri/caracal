// Adversary p6 (Home, 7f63bde against 651a990): with no payment at all, Home's closed "Money in" card draws six bars.
//
// 651a990 drew no bars when there was no payment (pays.length 0 gave one sentence), and drew a bar for a month read whole only
// when the best month held something (`max > 0 ? Math.max(4, share) : 0`). The port's closed-card mini bars (.ct-mini) use
// `readOf(m.key) === "none" ? 0 : Math.max(4, pctOf(m.units))`, with no `max > 0` check, so "Nothing received yet" sits beside
// six bars at 4% and the current month's in the highlighted green.
//
// Promise: docs/decisions.md 1 Dec ("what is drawn matches the numbers"; Home "shows or draws ... a chart figure in a state
// where it previously did not" is the defect class); p4 row: "the closed chart's mini bars draw an unread month as nothing".
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState and useMemo, the useMoney
// hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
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

const WALLET = "CWALLETP6MINIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RATE = { rate: "1500.00", day: "2026-11-29" };

function render() {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP6", ledger: 100, pots: { tax: BigInt(0), goal: BigInt(0), spend: BigInt(0) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    // No payment at all, and the whole history was read: Home says "Nothing received yet".
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP6", payments: [], today: RATE, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-29T00:00:00Z" }, complete: true } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return mount(HomePage as (p: unknown) => unknown, {})();
}

describe("adversary p6: Home draws no bars for money that never arrived", () => {
  const tree = render();
  const text = JSON.stringify(all(tree).map((e) => e.props.children).filter((c) => typeof c === "string"));
  const mini = all(tree).find((e) => e.type === "span" && e.props.className === "ct-mini")!;
  const heights = all(mini)
    .filter((e) => e.type === "span" && e.props.style !== undefined)
    .map((e) => String((e.props.style as Record<string, string>).height));

  it("control: the card says nothing was received, and has six mini bars", () => {
    expect(text).toContain("Nothing received yet");
    expect(heights).toHaveLength(6);
  });

  it("no mini bar is drawn above 0% when every month is zero", () => {
    expect(heights.filter((h) => h !== "0%")).toEqual([]);
  });
});

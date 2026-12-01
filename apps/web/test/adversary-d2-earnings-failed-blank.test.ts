// Adversary d2 (1): when the payments read fails (the browser's fetch of /money/earnings fails, or the route answers
// 429 or 500), the Money page and Home show nothing at all: no message and no Try again.
//
// Promises: app/money/page.tsx header, "a read that fails says so, with Try again, and nothing on the page is guessed";
// lib/money/use-money.ts fetchEarnings returns { kind: "failed", message } for exactly this case ("Your payments could
// not be read just now.", "Reading your payments took longer than 2 minutes ..."). Both pages pick that message up
// only inside `if (ready && loaded && outcome)` / `else if (loaded && outcome)`, but `outcome` is null unless
// `earnings.kind === "read"`, so the `earnings.kind === "failed"` branch can never run and the body stays null.
//
// Real: MoneyPage and HomePage (run as functions through the d1 harness). Faked: React's useState (slot list) and
// useMemo, the useMoney hook (fixed state), today's date, and the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import MoneyPage from "../src/app/money/page";
import { find, mount, text } from "./adversary-d1-harness";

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

const WALLET = "CWALLETD2EARNINGSFAILEDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const present = {
  kind: "present" as const,
  split: "CSPLITD2",
  ledger: 100,
  pots: { tax: BigInt(10_000_000), goal: BigInt(20_000_000), spend: BigInt(70_000_000) },
  config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 },
};
const money = (earnings: unknown) => ({
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: present },
  earnings,
  plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
});

const failedRead = { kind: "failed", message: "Your payments could not be read just now." };
const unavailable = { kind: "read", outcome: { status: "unavailable", message: "Your payments could not be read just now." } };

function shown(page: (p: unknown) => unknown, earnings: unknown) {
  state.money = money(earnings);
  const tree = mount(page as (p: unknown) => unknown, {})();
  return { words: text(tree), tryAgain: find(tree, (e) => e.type === "button" && text(e).endsWith("Try again")) };
}

describe("adversary d2: a failed payments read is said, with Try again", () => {
  it("control: the route answering 'unavailable' shows its message and Try again (Money)", () => {
    const s = shown(MoneyPage as never, unavailable);
    expect(s.words).toContain("This did not load");
    expect(s.tryAgain).toBeDefined();
  });

  it("control: the route answering 'unavailable' shows its message and Try again (Home)", () => {
    const s = shown(HomePage as never, unavailable);
    expect(s.words).toContain("This did not load");
    expect(s.tryAgain).toBeDefined();
  });

  it("Money: a failed fetch of /money/earnings says so and offers Try again", () => {
    const s = shown(MoneyPage as never, failedRead);
    expect(s.words).toContain("Your payments could not be read just now.");
    expect(s.tryAgain).toBeDefined();
  });

  it("Home: a failed fetch of /money/earnings says so and offers Try again", () => {
    const s = shown(HomePage as never, failedRead);
    expect(s.words).toContain("Your payments could not be read just now.");
    expect(s.tryAgain).toBeDefined();
  });
});

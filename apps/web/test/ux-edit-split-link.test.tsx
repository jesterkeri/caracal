// Home's "Edit split" goes straight to the slider (/money#split); "Edit goal" keeps going to the goal. (The + menu's link is pinned to /split by design-fab-menu-focus.test.tsx, which this change may not edit.)
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETUXEDITSPLITAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "present", split: "CSPLITUX", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
  earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITUX", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
  plans: { ok: true, plans: EMPTY_PLANS },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

/** The href of the first link whose text starts with `label`. */
const hrefOf = (html: string, label: string) => new RegExp(`<a [^>]*href="([^"]*)"[^>]*>\\s*${label}`).exec(html)?.[1];

describe("Edit split", () => {
  it("Home's Pots header goes to the slider", () => {
    expect(hrefOf(renderToStaticMarkup(<HomePage />), "Edit split")).toBe("/money#split");
  });
  it("Edit goal still goes to the goal", () => {
    expect(renderToStaticMarkup(<HomePage />)).toMatch(/href="\/money#savings">(<!-- -->)?\s*(Set a goal|Edit goal)/);
  });
});

// Adversary p27 (c85a56d): Home's Tax and Goal pot cards are closed on first render (data-open="false", the toggle says
// aria-expanded="false"), and CSS clips each card's body (.pc-more: grid-template-rows 0fr, overflow hidden, opacity 0 on its
// child) to nothing. Nothing makes the body inert or hidden, so the "See tax estimate" and "Edit goal" links, the pot's
// amount and its footer sentence stay in the tab order and the accessibility tree while nobody can see them. Measured in
// Chromium on the preview server at 390 px and at 1280 px: a Tab walk of /home lands on "See tax estimate" with its card
// 0 px tall (the link sits 52 px below the card's bottom edge, 0% of it reachable by eye), then on "Edit goal" the same way.
//
// Promise: docs/decisions.md 2026-12-01 "Codex design 1:1 R1" #1 ("a closed ... card clipped its body to nothing but left its
// controls in the tab order and the accessibility tree ... a closed card's body is now inert, an open one is not") and the
// task's rule "nothing hidden (clipped, collapsed, folded, a closed sheet or card) is reachable or read out". The pot cards
// are new in the port (651a990 had no .pc-more), so this is not inherited. A closed pot card's body must be inert or hidden;
// the open one (Spend, open by default) must stay reachable.
//
// Real: HomePage rendered to static markup, lib/money. Faked: the useMoney hook (fixed state), today's date, the snackbar.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP27HOMEPOTSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "present", split: "CSPLITP27", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
  earnings: {
    kind: "read",
    outcome: {
      status: "ok",
      splitContract: "CSPLITP27",
      payments: [{ id: "0000000000000000001-0000000001", txHash: "a".repeat(64), date: "2026-11-25", occurredAt: "2026-11-25T10:00:00Z", amount: "100.0000000", goal: "20.0000000", tax: "10.0000000", from: "GPAYERP27HOMEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", invoiceRef: "INV-1", rate }],
      today: rate,
      coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" },
      complete: true,
    },
  },
  plans: { ok: true, plans: EMPTY_PLANS },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

const html = renderToStaticMarkup(<HomePage />);
const tag = (id: string) => new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0] ?? "";
const hidden = (t: string) => /\binert\b|\shidden=""|aria-hidden="true"/.test(t);

describe("adversary p27: Home's closed pot cards do not leave their bodies reachable", () => {
  it("control: Tax and Goal are drawn closed, Spend open, and the Tax body holds the link", () => {
    expect(html).toMatch(/data-pot="tax" data-open="false"/);
    expect(html).toMatch(/data-pot="goal" data-open="false"/);
    expect(html).toMatch(/data-pot="spend" data-open="true"/);
    expect(html).toContain("See tax estimate");
    expect(tag("pot-tax")).not.toBe("");
    expect(hidden(tag("pot-spend"))).toBe(false);
  });

  it("the closed Tax card's body (#pot-tax) is inert or hidden, as a closed Money card's body is", () => {
    expect(hidden(tag("pot-tax"))).toBe(true);
  });

  it("the closed Goal card's body (#pot-goal) is inert or hidden", () => {
    expect(hidden(tag("pot-goal"))).toBe(true);
  });
});

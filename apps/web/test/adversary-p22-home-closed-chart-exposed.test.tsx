// Adversary p22 (Home's Money in chart, 463679d): on a phone the card is closed (chartOpen false, the toggle says
// aria-expanded="false") and CSS clips #chart-more to nothing (app.css .chart-more: grid-template-rows 0fr, overflow
// hidden, opacity 0 on its child). Nothing makes it inert or hidden, so the chart's image label ("USDC received per
// month: ...") and the "This month" / "So far in" figures stay in the accessibility tree while nobody can see them.
//
// Promise: docs/decisions.md 2026-12-01 "Codex design 1:1 R1" #1 ("a closed ... card clipped its body to nothing but left
// its ... accessibility tree ... a closed card's body is now inert") and the p1 row (folded bodies inert), for Money, and
// the task's "nothing they cannot see is reachable ... the same holds on Home's chart". On a laptop the body is drawn open
// whatever the toggle says (bridge.css), so a fix must keep it exposed there; this test renders on the server, which
// counts as narrow (useWide), where the card is closed.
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

const WALLET = "CWALLETP22HOMECHARTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "present", split: "CSPLITP22", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
  earnings: {
    kind: "read",
    outcome: {
      status: "ok",
      splitContract: "CSPLITP22",
      payments: [{ id: "0000000000000000001-0000000001", txHash: "a".repeat(64), date: "2026-11-25", occurredAt: "2026-11-25T10:00:00Z", amount: "100.0000000", goal: "20.0000000", tax: "10.0000000", from: "GPAYERP22HOMEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", invoiceRef: "INV-1", rate }],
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

describe("adversary p22: Home's closed Money in chart does not leave its body in the accessibility tree", () => {
  it("control: the chart is drawn, closed on first render, and its body holds the image label", () => {
    expect(html).toMatch(/aria-expanded="false"[^>]*aria-controls="chart-more"|aria-controls="chart-more"[^>]*aria-expanded="false"/);
    expect(html).toContain("USDC received per month");
  });

  it("the closed body (#chart-more) is inert or hidden, as a closed Money card's body is", () => {
    const t = tag("chart-more");
    expect(t).not.toBe("");
    expect(/\binert\b|\shidden=""|aria-hidden="true"/.test(t)).toBe(true);
  });
});

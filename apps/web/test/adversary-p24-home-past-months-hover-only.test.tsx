// Adversary p24 (ed34f8e): Home's "Money in" chart gives each past month's amount only in a native `title` attribute on the
// bar ("Sep: 44.75 USDC"), which a browser shows only on a mouse hover. The bars take no focus and nothing else on the page
// (the chart stats say this month and the year; the Paid list shows the latest five payments, not month totals) draws a
// past month's figure as text. A sighted touch or keyboard user cannot read September's total. Codex R2 found exactly this
// on Money > Earnings and added an "Each month" list there; Home has the same chart and got none.
//
// Promise: docs/decisions.md 2026-12-01 "Codex design 1:1 R2" ("A tip the design shows only on hover cannot be the only
// place a figure is on screen") and the task spec ("Every figure the page puts on screen for a mouse user must also be
// readable on screen by a sighted touch user and a sighted keyboard user").
//
// Real: HomePage rendered to static markup, lib/money. Faked: the useMoney hook (fixed state), today's date, the snackbar.
// The check reads text nodes only (tags and their attributes, so title and aria-label, are stripped).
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

const WALLET = "CWALLETP24HOMEPASTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const PAYER = "GPAYERP24HOMEPASTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
const pay = (n: number, date: string, amount: string) => ({ id: `00000000000000000${n}-000000000${n}`, txHash: String(n).repeat(64).slice(0, 64), date, occurredAt: `${date}T10:00:00Z`, amount, goal: "0.0000000", tax: "0.0000000", from: PAYER, invoiceRef: `INV-${n}`, rate });
// September: 33.25 + 11.50 = 44.75 in two payments, and five newer November payments push both out of the "latest 5" list.
const payments = [pay(1, "2026-09-03", "33.2500000"), pay(2, "2026-09-10", "11.5000000"), ...[11, 12, 13, 14, 15].map((n, i) => pay(n, `2026-11-${String(10 + i).padStart(2, "0")}`, `${100 + n}.0000000`))];
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "present", split: "CSPLITP24", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
  earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP24", payments, today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
  plans: { ok: true, plans: EMPTY_PLANS },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

const html = renderToStaticMarkup(<HomePage />);
const onScreenText = html.replace(/<[^>]*>/g, " ");

describe("adversary p24: Home's past-month amounts are readable without a mouse", () => {
  it("control: the chart is drawn and the bar's hover title carries September's total", () => {
    expect(html).toContain("USDC received per month");
    expect(html).toContain('title="Sep: 44.75 USDC"');
  });

  it("September's total is text on the page, not only in the bar's hover title or the image label", () => {
    expect(onScreenText).toContain("44.75");
  });
});

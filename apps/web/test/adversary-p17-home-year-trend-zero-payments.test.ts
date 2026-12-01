// Adversary p17 (Home, 7ea6af2 against 651a990): Home's Money in card draws the green "trend up" chip with an up arrow
// next to "0 payments" in the "So far in <year>" figure.
//
// 651a990 said "0.00 USDC so far in 2027, 0 payments" in words and drew no arrow. The port draws the year figure's second
// line as <span className="trend up"><Ic id="i-ne" />{yearCount} payments</span> for every count, so a year with no
// payment (for example early January, when every payment is last year's) is drawn as rising. Adversary p15 proved the same
// kind of defect for "same as <month>" (an up arrow on an unchanged month) and decisions.md 1 Dec fixed it: a figure that
// does not rise is not drawn with an up arrow.
//
// Promise: docs/decisions.md 1 Dec ("Display only ... no word, number, link or condition changed otherwise"; p15: "the
// chart's 'same as <month>' drew an up arrow; it now draws no arrow, in a neutral chip"; "a claim the data read does not
// support").
//
// Real: HomePage (run as a function through the d1 harness), lib/money. Faked: React's useState and useMemo, the useMoney
// hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { all, mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2027-01-05", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP17YEARAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2027-01-05";
const RATE = { rate: "1500.00", day: TODAY };

const pay = (n: number, date: string, usdc: string): EarningPayment => ({
  id: `000000000000000000${n}-0000000001`,
  txHash: String(n).repeat(64),
  date,
  occurredAt: `${date}T10:00:00Z`,
  amount: usdc,
  goal: "0.0000000",
  tax: "0.0000000",
  from: "GPAYERP17YEARAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "",
  rate: RATE,
});

/** The year figure's trend chip (the element whose own words end in "payment" or "payments"), with its classes and whether it holds an arrow icon. */
function yearChip(payments: EarningPayment[]) {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITP17", ledger: 100, pots: { tax: BigInt(0), goal: BigInt(0), spend: BigInt(1_000_000_000) }, config: { owner: WALLET, token: "CUSDC", taxBps: 0, goalBps: 0 } } },
    // The whole history was read.
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP17", payments, today: RATE, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: `${TODAY}T00:00:00Z` }, complete: true } },
    plans: { ok: true, plans: EMPTY_PLANS },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  const tree = mount(HomePage as (p: unknown) => unknown, {})();
  const chip = all(tree).find((e) => typeof e.props.className === "string" && /\btrend\b/.test(e.props.className as string) && /\bpayments?$/.test(text(e.props.children)));
  if (!chip) return null;
  const arrows = all(chip.props.children).filter((e) => e.props.id === "i-ne" || e.props.id === "i-up" || e.props.id === "i-down");
  return { cls: String(chip.props.className), words: text(chip.props.children), arrows: arrows.length };
}

describe("adversary p17: Home's year figure draws no rising arrow beside '0 payments'", () => {
  it("control: a payment this year shows its count in the chip", () => {
    const c = yearChip([pay(1, "2027-01-03", "10.0000000"), pay(2, "2026-12-20", "10.0000000")]);
    expect(c).not.toBeNull();
    expect(c!.words).toContain("1 payment");
  });

  it("control: only last year's payments, so the year so far holds none", () => {
    const c = yearChip([pay(1, "2026-12-20", "10.0000000")]);
    expect(c).not.toBeNull();
    expect(c!.words).toContain("0 payments");
  });

  it("with no payment this year the chip is not the green 'up' chip and holds no arrow", () => {
    const c = yearChip([pay(1, "2026-12-20", "10.0000000")])!;
    expect(c.cls.split(/\s+/), `chip classes beside "${c.words}"`).not.toContain("up");
    expect(c.arrows, `arrow icons beside "${c.words}"`).toBe(0);
  });
});

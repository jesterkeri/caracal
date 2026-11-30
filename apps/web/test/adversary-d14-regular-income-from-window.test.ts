// Adversary d14 (1): the Earnings tab states "0.00 USDC a month from regular clients", "Your regular income is about
// 0.00 USDC a month. That covers 0% of your bills" and "0 regular" as plain fact, when it only has the payments the
// RPC still keeps (about 7 days, lib/tax/chain-payments.ts "Coverage").
//
// The person marked Alice as a regular client (plans.sources) while her monthly payment was inside that window. A few
// days later it has aged out: the payments list holds only Bob, a one-off. payersOf builds payers from the payments
// alone, so Alice is gone, regularMonthly sums nothing, and the tab says her income is 0.00 a month and that it covers
// 0% of the person's bills. That is "unknown" said as "none": the d12 and d13 rows hold that "a month it cannot see is
// not 'nothing'", and the standing rule is that a page never claims what it does not know. The same page, when the
// whole history is read (complete: true), is right to say 0.00 (the control).
//
// Real: EarningsTab (run as a function through the d1 harness), lib/money/derive, lib/money/plans. Faked: React's
// useState only.
import { describe, expect, it, vi } from "vitest";
import { EarningsTab } from "../src/app/money/earnings-tab";
import { payersOf, paysOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { find, mount, text, type El } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const ALICE = "GALICED14REGULARCLIENTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const BOB = "GBOBD14ONEOFFCLIENTBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const TODAY = "2026-11-30";

const pay = (day: string, usdc: string, n: number, from: string): EarningPayment => ({
  id: `000000000000000000${n}-0000000001`,
  txHash: String(n).repeat(64),
  date: day,
  occurredAt: `${day}T10:00:00Z`,
  amount: `${usdc}.0000000`,
  goal: "0.0000000",
  tax: "0.0000000",
  from,
  invoiceRef: `INV-${n}`,
  rate: { rate: "1500.00", day },
});

// Alice is labelled regular. Her last payment (5 Nov) is older than the 24 Nov start of what Caracal can read, so the
// list holds only Bob's 27 Nov project payment. The person has one bill, so the runway card has a "covers" answer.
const plans: Plans = {
  ...EMPTY_PLANS,
  sources: { [ALICE]: { kind: "regular" } },
  bills: [{ id: "b1", name: "Rent", kobo: BigInt(5_000_000), every: "month", due: "2026-12-01" }],
};

function tab(complete: boolean) {
  const pays = paysOf([pay("2026-11-27", "100", 1, BOB)]);
  return mount(EarningsTab, {
    today: TODAY,
    rate: { rate: "1500.00", day: TODAY },
    pays,
    payers: payersOf(pays, plans.sources, TODAY),
    plans,
    spendUnits: BigInt(700_000_000),
    goalUnits: BigInt(0),
    complete,
    coverageFrom: "2026-11-24T00:00:00Z",
    onPayment: () => {},
    onSource: () => {},
    onWatch: () => {},
    okd: (from: string) => plans.sources[from]?.okd,
  })();
}

const cls = (e: El, c: string) => typeof e.props.className === "string" && e.props.className.split(" ").includes(c);
/** The hero's regular-income line, if the tab draws one. */
const regularStat = (n: unknown) => find(n, (x) => cls(x, "iv-stat") && /regular clients/.test(text(x)));
const answer = (n: unknown) => find(n, (x) => cls(x, "ms-answer"));

describe("adversary d14: regular income is not 'none' when the list cannot see the regular client", () => {
  it("control: the whole history is read (complete), Alice never paid, so 0.00 a month from regular clients is true", () => {
    const t = tab(true);
    expect(text(regularStat(t))).toContain("0.00USDC a month from regular clients");
    expect(text(answer(t))).toContain("regular income is about 0.00 USDC a month");
  });

  it("only 24 Nov on is readable: the hero does not say 0.00 USDC a month from regular clients without saying it is from what was read", () => {
    const stat = regularStat(tab(false));
    // Either no figure is drawn, or it says what it covers (the day) or that it is not known.
    if (stat) expect(text(stat)).toMatch(/24 Nov|not known|unknown|since/i);
  });

  it("only 24 Nov on is readable: 'If income stopped' does not say regular income is about 0.00 USDC and covers 0% of the bills as fact", () => {
    const a = answer(tab(false));
    if (a) expect(text(a)).toMatch(/24 Nov|not known|unknown|since/i);
  });
});

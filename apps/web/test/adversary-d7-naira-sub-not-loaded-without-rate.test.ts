// Adversary d7 (3): with no CBN rate for the last 10 days, the Subscriptions card says "Not loaded" for what the
// subscriptions come to a month even when every subscription is paid in naira, which needs no rate. spending-tab.tsx
// works `monthlySubs` out with `r ? subMonthlyKobo(sb, r.rate) : null` for every subscription, so one missing rate
// blanks a total that is exactly the sum of the naira amounts the list under it shows. The Bills card beside it still
// shows its naira total (bills are naira), so the two cards disagree about what is known.
//
// Promise: task spec, "a page never claims what it does not know" (and its converse, a page does not say it cannot
// know what it does): math.ts subMonthlyKobo "Null when the rate cannot be read" only for a dollar subscription
// (a naira one returns before the rate is read). A fix totals the naira subscriptions without a rate and says
// "Not loaded" only when a dollar subscription needs one, and passes this test.
//
// Real: SpendingTab (run as a function through the d1 harness), lib/money. Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import type { Sub } from "../src/lib/money/math";
import { all, mount, text, type El } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-29";
const naira: Sub = { id: "s1", name: "Gym", cur: "ngn", amount: BigInt(450_000), every: "month", renew: "2026-12-05" };
const dollar: Sub = { id: "s2", name: "Figma", cur: "usd", amount: BigInt(120_000_000), every: "month", renew: "2026-12-07" };

/** What the Subscriptions card shows as its monthly amount, with no CBN rate read. */
function subsCard(subs: Sub[]): string {
  const plans: Plans = { ...EMPTY_PLANS, subs };
  const tree = mount(SpendingTab, { today: TODAY, rate: null, plans, spendUnits: BigInt(1_000_000_000), safe: null, taxSeen: null, onBill: () => {}, onSub: () => {} })();
  const card = all(tree).find((e: El) => e.props.id === "subs" && "amt" in e.props)!;
  return text(card.props.amt);
}

describe("adversary d7: a naira-only subscriptions total needs no rate", () => {
  it("control: with a dollar subscription and no rate, the total really is not known", () => {
    expect(subsCard([naira, dollar])).toContain("Not loaded");
  });

  it("control: no subscriptions at all is no amount, not 'Not loaded'", () => {
    expect(subsCard([])).not.toContain("Not loaded");
  });

  it("one naira subscription of N4,500.00 a month shows N4,500.00 a month without a rate", () => {
    const shown = subsCard([naira]);
    expect(shown).not.toContain("Not loaded");
    expect(shown).toContain("4,500.00");
  });
});

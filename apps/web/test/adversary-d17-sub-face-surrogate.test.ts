// Adversary d17 (2, second place): the Subscriptions card's little faces show `sb.name[0]` (spending-tab.tsx, the
// `ms-faces` list), the first UTF-16 code unit of the name the person typed. A subscription named "🎵 Music" (an emoji
// first is common in a name someone types themselves) puts half of a surrogate pair on screen.
//
// Promise: task spec goal 5 (a page shows something broken for data a person could produce); same family as
// adversary-d17-avatar-initials-surrogate.test.ts. A fix takes the first whole character and passes this test.
//
// Real: SpendingTab (run as a function through the d1 harness), lib/money. Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { SpendingTab } from "../src/app/money/spending-tab";
import { safeToSpend, type Sub } from "../src/lib/money/math";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { all, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const TODAY = "2026-11-29";
const RATE = "1455.12";
const SPEND = BigInt(1_000_000_000);
/** A lone high or low surrogate: half of a character. */
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** The text of each little face on the Subscriptions card. */
function faces(name: string): string[] {
  const subs: Sub[] = [{ id: "s1", name, cur: "usd", amount: BigInt(100_000_000), every: "month", renew: "2026-12-05" }];
  const plans: Plans = { ...EMPTY_PLANS, subs };
  const safe = safeToSpend({ spendUnits: SPEND, goalPotUnits: BigInt(0), taxPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), goals: [], bills: [], subs, taxEstimateKobo: BigInt(0), rate: RATE, today: TODAY });
  const tree = mount(SpendingTab, { today: TODAY, rate: { rate: RATE, day: TODAY }, plans, spendUnits: SPEND, safe, taxSeen: null, onBill: () => {}, onSub: () => {} })();
  return all(tree)
    .filter((e) => e.type === "i" && typeof e.props.className === "string" && e.props.className.startsWith("face-"))
    .map((e) => text(e));
}

describe("adversary d17: a subscription's face is a whole character", () => {
  it("control: a plain name gives its first letter", () => {
    expect(faces("Music")).toEqual(["M"]);
  });

  it("a name that starts with an emoji does not put half of it on screen", () => {
    const got = faces("🎵 Music");
    expect(got).toHaveLength(1);
    expect(LONE.test(got[0]!), JSON.stringify(got)).toBe(false);
  });
});

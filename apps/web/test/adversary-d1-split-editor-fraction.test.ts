// Adversary d1 (3): the Money page's "Your split" editor rounds a split with a fractional percent, so it states a
// wrong split and, changing only Goal, hands /split a Tax percent the person did not choose.
//
// Promises: lib/split/prefill.ts header, `?tax=&goal=#change` "fills Change the split ... It only fills the form";
// the person's choice must be what is carried (goal 2). /split accepts and the contract stores a split in basis points
// with up to 2 decimals (lib/split/amounts.ts parsePercent: "12.5" is 1250), and Home and Profile show it exactly
// (bpsText: "12.5"). SplitEditor (app/money/savings-tab.tsx) rounds each to a whole percent: Math.round(taxBps / 100).
//
// Real: SavingsTab and its SplitEditor (run as functions through the test harness), lib/split. Faked: React's
// useState (slot list). The split shown is 12.5% Tax, 10% Goal, 77.5% Spend, a split /split itself accepts.
import { describe, expect, it, vi } from "vitest";
import { SavingsTab } from "../src/app/money/savings-tab";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { change, componentNamed, find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

/** The split editor as Savings draws it, for a stored split of `taxBps` and `goalBps`. */
function editor(taxBps: number, goalBps: number) {
  const tab = SavingsTab({ today: "2026-11-29", rate: null, plans: EMPTY_PLANS, goalPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), monthReadFrom: null, taxBps, goalBps, pays: [], onGoal: () => {}, onMove: () => {}, onPickGoal: () => {} });
  const el = componentNamed(tab, "SplitEditor")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  return { render };
}

describe("adversary d1: the split editor keeps the split's own percentages", () => {
  it("control: a whole-percent split (10% Tax, 20% Goal) is stated and handed over exactly", () => {
    const { render } = editor(1000, 2000);
    expect(text(render())).toContain("Tax 10%, Goal 20%, Spend 70%");
    (find(render(), (e) => e.type === "button" && e.props["aria-controls"] === "split-body")!.props.onClick as () => void)();
    (find(render(), (e) => e.props["aria-label"] === "Goal share")!.props.onChange as (e: unknown) => void)(change("25"));
    const href = find(render(), (e) => e.type === "a" && String(e.props.href).startsWith("/split?"))!.props.href;
    expect(href).toBe("/split?tax=10&goal=25#change");
  });

  it("a 12.5% Tax, 10% Goal split is stated as it is", () => {
    const { render } = editor(1250, 1000);
    expect(text(render())).toContain("Tax 12.5%, Goal 10%, Spend 77.5%"); // shown: "Tax 13%, Goal 10%, Spend 77%"
  });

  it("changing only Goal carries the Tax percent unchanged", () => {
    const { render } = editor(1250, 1000);
    (find(render(), (e) => e.type === "button" && e.props["aria-controls"] === "split-body")!.props.onClick as () => void)();
    (find(render(), (e) => e.props["aria-label"] === "Goal share")!.props.onChange as (e: unknown) => void)(change("20"));
    const href = find(render(), (e) => e.type === "a" && String(e.props.href).startsWith("/split?"))!.props.href;
    expect(href).toBe("/split?tax=12.5&goal=20#change"); // handed over: tax=13
  });
});

// Adversary d15: the Money page's "Your split" editor offers, and states, a split that adds up to more than 100%
// when the saved split is outside the sliders' ranges.
//
// Promise: app/money/savings-tab.tsx SplitEditor header, "Your split ... Tax up to 30%, Goal up to 50%, Spend the
// rest", and the on-screen text "Spend gets the rest". The split page accepts any Tax and Goal that add up to at most
// 100% (lib/split/amounts.ts splitProblem, parsePercent), so a person may have saved Tax 10% and Goal 90%. The editor
// keeps that Goal (its slider only goes to 50, so the thumb sits at 50 while the text says 90%), and moving Tax to 20%
// gives Tax 20 + Goal 90: Spend is shown as -10% (-50.00 USDC of a 500 USDC payment), and "Save split" hands /split a
// split it can only refuse ("cannot be more than 100%").
//
// Real: SavingsTab and its SplitEditor (run as functions through the d1 harness), lib/split. Faked: React's useState.
import { describe, expect, it, vi } from "vitest";
import { SavingsTab } from "../src/app/money/savings-tab";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { prefillOf } from "../src/lib/split/prefill";
import { splitProblem, parsePercent } from "../src/lib/split/amounts";
import { change, componentNamed, find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

/** The split editor as Savings draws it, for a stored split of `taxBps` and `goalBps`, opened. */
function editor(taxBps: number, goalBps: number) {
  const tab = SavingsTab({ today: "2026-11-29", rate: null, plans: EMPTY_PLANS, goalPotUnits: BigInt(0), goalThisMonthUnits: BigInt(0), monthReadFrom: null, taxBps, goalBps, pays: [], onGoal: () => {}, onMove: () => {}, onPickGoal: () => {} });
  const el = componentNamed(tab, "SplitEditor")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.type === "button" && e.props["aria-controls"] === "split-body")!.props.onClick as () => void)();
  return { render };
}

const saveLink = (t: unknown) => find(t, (e) => e.type === "a" && String(e.props.href).startsWith("/split?"))?.props.href as string | undefined;

describe("adversary d15: the split editor never states or offers a split over 100%", () => {
  it("control: a saved Tax 10% and Goal 90% (the split page accepts it) is stated as it is", () => {
    const { render } = editor(1000, 9000);
    expect(splitProblem(1000, 9000)).toBeNull();
    expect(text(render())).toContain("Tax 10%, Goal 90%, Spend 0%");
  });

  it("control: within the ranges, moving Tax hands /split a split that adds up", () => {
    const { render } = editor(1000, 2000);
    (find(render(), (e) => e.props["aria-label"] === "Tax share")!.props.onChange as (e: unknown) => void)(change("20"));
    expect(saveLink(render())).toBe("/split?tax=20&goal=20#change");
  });

  it("moving Tax on a saved Tax 10% / Goal 90% does not state a negative Spend or offer a split over 100%", () => {
    const { render } = editor(1000, 9000);
    (find(render(), (e) => e.props["aria-label"] === "Tax share")!.props.onChange as (e: unknown) => void)(change("20"));
    const shown = text(render());
    expect(shown).not.toMatch(/Spend\s*-\d/);
    const href = saveLink(render());
    if (href !== undefined) {
      const q = prefillOf(href.slice(href.indexOf("?")).replace(/#.*$/, ""));
      const tax = parsePercent(q.newTax ?? "", "Tax");
      const goal = parsePercent(q.newGoal ?? "", "Goal");
      expect(tax.ok && goal.ok && splitProblem(tax.value, goal.value)).toBeNull();
    }
  });
});

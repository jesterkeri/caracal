// Adversary d6 (1): the amount boxes read "0,500" as 500. d5 made a comma count only as a thousands separator
// (sheets.tsx `clean`: /^\d{1,3}([, ]\d{3})+(\.\d*)?$/), but the first group may be "0", "00" or "000", which no
// thousands grouping ever starts with. A person on a comma-decimal keyboard who types 0,500 (half a dollar) or 0,250
// has the sheet read 500 or 250, a thousand times what they chose, and the Move to Spend sheet hands that amount to
// /split. The same reader is used for bills, subscriptions and goal targets.
//
// Promise: d5's own rule, docs/decisions.md 2026-11-29 (d5, 2): "commas and spaces are now read only as thousands
// separators (1,000.5), and anything else is refused as an amount"; task spec goal 2 (the handoff carries a different
// amount than the person chose). 0,500 is not a thousands grouping: no number is written 0,500 with a thousands comma.
//
// Real: MoveForm (through MoneySheets and the d1 harness), lib/money/format and lib/split/prefill. Faked: React's
// useState (slot list), the browser store (in memory, no security questions set so the sheet goes straight to /split),
// window.location.assign.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import type { Plans } from "../src/lib/money/plans";
import { componentNamed, find, mount, submit } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD6LEADINGZEROAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const plans: Plans = { goals: [{ id: "g1", name: "Laptop", target: BigInt(15_000_000_000), by: "2027-06-30", share: 100 }], gi: 0, bills: [], subs: [], sources: {} };
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const assigned: string[] = [];

beforeEach(() => {
  assigned.length = 0;
  store.m.clear();
  (globalThis as unknown as { window: unknown }).window = { location: { assign: (u: string) => assigned.push(u) } };
});

/** Types `typed` into the Move sheet's amount box (a Goal pot of 2000 USDC) and presses Move. What /split is sent to, if anywhere. */
function moveTyped(typed: string): string | undefined {
  const sheets = MoneySheets({ open: { kind: "move" }, onClose: () => {}, plans, wallet: WALLET, today: "2026-11-29", rate: { rate: "1500.00", day: "2026-11-29" }, savePlans: () => true, toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(20_000_000_000), safeNow: null, safeAfterMove: () => null });
  const el = componentNamed(sheets, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  let tree = render();
  (componentNamed(tree, "AmountLine")!.props.onChange as (v: string) => void)(typed);
  tree = render();
  (find(tree, (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit());
  return assigned[0];
}

describe("adversary d6: a leading-zero first group is not a thousands grouping", () => {
  it("control: 1,000.5 hands /split 1000.5, and 0.5 hands it 0.5", () => {
    expect(moveTyped("1,000.5")).toBe("/split?move=goal&amount=1000.5#move");
    assigned.length = 0;
    expect(moveTyped("0.5")).toBe("/split?move=goal&amount=0.5#move");
  });

  it("0,500 (half a dollar with a decimal comma) is not handed to /split as 500 USDC", () => {
    // Either refused (nothing opens) or read as 0.5: never a thousand times what was typed.
    expect(moveTyped("0,500")).not.toBe("/split?move=goal&amount=500#move");
  });

  it("0 250 and 000,250 are not handed to /split as 250 USDC", () => {
    expect(moveTyped("0 250")).not.toBe("/split?move=goal&amount=250#move");
    assigned.length = 0;
    expect(moveTyped("000,250")).not.toBe("/split?move=goal&amount=250#move");
  });
});

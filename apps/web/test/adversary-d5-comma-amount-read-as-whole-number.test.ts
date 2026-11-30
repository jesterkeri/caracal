// Adversary d5 (2): the amount boxes drop every comma and space before reading the number (sheets.tsx `clean`), so
// "1,5" (one and a half, as a comma-decimal keyboard types it) is read as 15, "1,50" as 150 and "0,5" as 5. The Move to
// Spend sheet hands /split that amount: a person who typed 1,5 USDC sends 15 USDC through to the split page's Move form,
// ten times what they chose. A comma only means thousands in "1,000.50" (groups of three); anything else is not a
// number Caracal can read and should be refused like "1.2.3" is.
//
// Promises: task spec, goal 2, "The handoff to /split carries a different amount, direction or split than the person
// chose"; format.ts / math.ts, "money math exact"; prefill.ts header, "every check runs as for typed values" (the split
// page's own parseUsdc refuses "1,5", so the Money sheet is the more lenient of the two readers and turns it into 15
// before /split ever sees it).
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

const WALLET = "CWALLETD5COMMAAMOUNTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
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

describe("adversary d5: a comma that is not a thousands separator in the Move amount", () => {
  it("control: 1.5 hands /split 1.5 USDC and 1,000.5 hands it 1000.5", () => {
    expect(moveTyped("1.5")).toBe("/split?move=goal&amount=1.5#move");
    assigned.length = 0;
    expect(moveTyped("1,000.5")).toBe("/split?move=goal&amount=1000.5#move");
  });

  it("1,5 (one and a half with a decimal comma) is not handed to /split as 15 USDC", () => {
    // Either refused (nothing opens) or read as 1.5: never ten times what was typed.
    expect(moveTyped("1,5")).not.toBe("/split?move=goal&amount=15#move");
  });

  it("1,50 is not handed to /split as 150 USDC", () => {
    expect(moveTyped("1,50")).not.toBe("/split?move=goal&amount=150#move");
  });
});

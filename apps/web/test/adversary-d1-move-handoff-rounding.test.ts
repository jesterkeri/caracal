// Adversary d1 (1): Move to Spend hands /split an amount other than the one the person chose, and the "All" amount
// it starts with can be more than the Goal pot.
//
// Promises: app/money/sheets.tsx header, "this sheet only checks the security questions and opens that page with the
// move filled in"; lib/split/prefill.ts header, "`?move=goal&amount=#move` fills a move from the Goal pot to Spend ...
// It only fills the form: the person still checks it". docs/decisions.md 2026-11-29: "Move to Spend ... open /split
// with the values filled in". The person types an amount in USDC (up to 7 decimals, as /split's parseUsdc accepts);
// the link must carry that amount. MoveForm builds it with unitsText(), which rounds half up to 2 decimals.
//
// Real: MoveForm (run as a function through the test harness), lib/money, lib/split/prefill. Faked: React's useState
// (slot list), window.location.assign (records the address), the browser store (empty: no security questions set,
// so Move goes straight to the hand-off, as it does for a person with no goal questions).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { EMPTY_PLANS } from "../src/lib/money/plans";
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

const WALLET = "CWALLETD1MOVEHANDOFFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const assigned: string[] = [];

beforeEach(() => {
  assigned.length = 0;
  (globalThis as unknown as { window: unknown }).window = { location: { assign: (u: string) => assigned.push(u) } };
});

/** The Move to Spend form for a Goal pot of `pot` smallest units, mounted. */
function moveForm(pot: bigint) {
  const sheets = MoneySheets({
    open: { kind: "move" },
    onClose: () => {},
    plans: EMPTY_PLANS,
    wallet: WALLET,
    today: "2026-11-29",
    rate: { rate: "1500.00", day: "2026-11-29" },
    savePlans: () => true,
    toast: () => {},
    goalThisMonthUnits: BigInt(0), goalPotUnits: pot,
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, "MoveForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  const tree = () => render();
  return {
    type: (v: string) => {
      const t = tree();
      (find(t, (e) => e.props.id === "m-amt")!.props.onChange as (v: string) => void)(v);
    },
    shown: () => find(tree(), (e) => e.props.id === "m-amt")!.props.value as string,
    send: () => (find(tree(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit()),
  };
}

const href = (amount: string) => `/split?move=goal&amount=${amount}#move`;

describe("adversary d1: Move to Spend hands /split the amount the person typed", () => {
  it("control: a whole-cent amount in a larger pot is handed over as typed", () => {
    const f = moveForm(BigInt(1_000_000_000)); // 100 USDC
    f.type("12.34");
    f.send();
    expect(assigned).toEqual([href("12.34")]);
  });

  it("control: the harness reaches the real input handler", () => {
    const f = moveForm(BigInt(1_000_000_000));
    f.type("7");
    expect(f.shown()).toBe("7");
  });

  it("an amount with more than 2 decimals is handed over as typed, not rounded", () => {
    const f = moveForm(BigInt(1_000_000_000)); // 100 USDC in the pot
    f.type("12.3456789"); // valid for /split's parseUsdc (7 decimals), and within the pot
    f.send();
    expect(assigned).toEqual([href("12.3456789")]);
  });

  it("the amount the form starts with (the whole Goal pot) can be sent when the pot has more than 2 decimals", () => {
    const f = moveForm(BigInt(123_456_789)); // 12.3456789 USDC: a share of a payment, as a real pot is
    f.send(); // "Move" with the form as it opens
    expect(assigned).toHaveLength(1);
  });
});

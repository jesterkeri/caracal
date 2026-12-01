// Adversary d19 (2): saving a bill says "Safe to spend now sets aside N a month for it" although Safe to spend is not
// shown (it waits for a tax estimate, or for a CBN rate), so the page claims a figure it has not got.
//
// Promise: the standing rule "a page never claims what it does not know"; docs/decisions.md 2026-11-30 "Codex design
// R1" P1: Safe to spend "now stands only on a current estimate (lib/money/plans.ts taxBasis): none kept ... shows 'Needs
// a tax estimate'". Everyone starts with no estimate (the Tax step is optional in the guided setup), so every first bill
// is saved while Safe to spend says "Needs a tax estimate", and the toast still says Safe to spend "now sets aside" it.
//
// The Money page hands the sheets `safeNow` = Safe to spend in kobo, or null when it is not shown
// (app/money/page.tsx `safeNow={safe?.safeKobo ?? null}`). BillForm ignores it and always adds the sentence.
//
// Real: BillForm (through MoneySheets and the d1 harness). Faked: React's useState (slot list), the browser store.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { change, componentNamed, find, mount, submit } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD19BILLTOASTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

/** Adds a 50,000 naira monthly bill called Rent through the real sheet and returns the toast it showed. */
function addRent(safeNow: bigint | null) {
  const toasts: string[] = [];
  const saved: Plans[] = [];
  const sheets = MoneySheets({
    open: { kind: "bill", id: null },
    onClose: () => {},
    plans: EMPTY_PLANS,
    wallet: WALLET,
    today: "2026-11-29",
    rate: { rate: "1500.00", day: "2026-11-29" },
    savePlans: (p) => (saved.push(p), true),
    toast: (t) => void toasts.push(t),
    goalThisMonthUnits: BigInt(0),
    goalPotUnits: BigInt(0),
    safeNow,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, "BillForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.props.id === "b-amt")!.props.onChange as (v: string) => void)("50000");
  (find(render(), (e) => e.props.className === "input" && e.props.autoComplete === "off")!.props.onChange as (e: unknown) => void)(change("Rent"));
  (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit());
  return { toasts, saved };
}

describe("adversary d19: the toast after saving a bill", () => {
  it("control: the bill is saved and the toast names it", () => {
    const r = addRent(null);
    expect(r.saved).toHaveLength(1);
    expect(r.toasts[0]).toContain("Rent saved.");
  });

  it("control: with Safe to spend showing, the toast may say it sets the share aside", () => {
    const r = addRent(BigInt(10_000_000));
    expect(r.toasts[0]).toContain("Safe to spend now sets aside ₦50,000.00 a month");
  });

  it("with Safe to spend not shown, the toast does not say Safe to spend now sets money aside", () => {
    const r = addRent(null);
    expect(r.toasts[0]).not.toMatch(/Safe to spend now sets aside/);
  });
});

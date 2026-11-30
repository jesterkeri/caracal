// Adversary d2 (5): saving a bill says Safe to spend sets aside one amount a month, and sets aside another.
//
// Promise: app/money/sheets.tsx BillForm toast, "{name} saved. Safe to spend now sets aside N a month for it", and the
// help line "N held back each month". lib/money/math.ts billMonthly (what Safe to spend, the Spending list and the
// Earnings runway really use) rounds half up to the kobo ("Each conversion rounds half up to the kobo, once"). The
// sheet instead divides by the period with BigInt `/`, which truncates, so a 3-monthly bill of 100.01 naira (10001
// kobo, a third is 3333.67) is said to set aside 33.33 and sets aside 33.34.
//
// Real: BillForm (through MoneySheets and the d1 harness), lib/money. Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { koboText } from "../src/lib/money/format";
import { billMonthly } from "../src/lib/money/math";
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

/** Adds a bill of `naira` paid `every`, and returns what the sheet said and the bill it saved. */
function addBill(naira: string, every: "month" | "quarter" | "year") {
  let saved: Plans | null = null;
  const toasts: string[] = [];
  const sheets = MoneySheets({
    open: { kind: "bill", id: null },
    onClose: () => {},
    plans: EMPTY_PLANS,
    wallet: "CWALLETD2BILLROUNDINGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    today: "2026-11-29",
    rate: { rate: "1500.00", day: "2026-11-29" },
    savePlans: (p) => ((saved = p), true),
    toast: (t) => void toasts.push(t),
    goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(0),
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, "BillForm")!;
  const render = mount(el.type as (p: unknown) => unknown, el.props);
  (find(render(), (e) => e.props.id === "b-amt")!.props.onChange as (v: string) => void)(naira);
  (find(render(), (e) => e.props.className === "input" && e.props.autoComplete === "off")!.props.onChange as (e: unknown) => void)(change("Rent"));
  (find(render(), (e) => e.props.labelledBy === "every-l")!.props.onChange as (v: string) => void)(every);
  (find(render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit());
  return { toast: toasts[0]!, bill: (saved as Plans | null)!.bills[0]! };
}

describe("adversary d2: a saved bill is set aside as the sheet said", () => {
  it("control: a monthly bill is said to set aside exactly what billMonthly holds back", () => {
    const r = addBill("100.01", "month");
    expect(r.toast).toContain(`₦${koboText(billMonthly(r.bill))} a month`);
  });

  it("a 3-monthly bill of 100.01 naira is said to set aside what billMonthly holds back (33.34)", () => {
    const r = addBill("100.01", "quarter");
    expect(koboText(billMonthly(r.bill))).toBe("33.34");
    expect(r.toast).toContain(`₦33.34 a month`); // says 33.33
  });
});

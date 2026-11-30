// Adversary d16 (3): a payer's "kind of income" sheet, left open while another tab changes that payer, writes the
// stale kind it was opened with over the other tab's choice, with no refusal and no word.
//
// Tab A opens the sheet for a payer marked Regular. Tab B (same wallet, same localStorage) changes that payer to
// Project; tab A's plans follow (the storage event, use-money.ts). In A the sheet still offers "Mark as ended", and
// pressing it saves { kind: "regular", ended: true }: B's Project is gone. The bill, subscription and goal sheets
// refuse in this case ("This was changed or deleted in another tab, so nothing changed here", d4, d6); the source
// sheet puts the Payer object it was opened with (`kind`, `ended`) back instead.
//
// Promise: the plans are the person's own notes and are never "silently overwritten" (docs/decisions.md d4, d6: a
// sheet's save must never land on something the person was not editing); plans.ts header "A record that cannot be read
// is reported, never guessed at or silently replaced".
//
// Real: SourceForm (through MoneySheets and the d1 harness), lib/money/plans. Faked: React's useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { componentNamed, find, mount, text, type El } from "./adversary-d1-harness";
import type { Payer } from "../src/lib/money/derive";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const FROM = "GPAYERD16SOURCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const payer: Payer = { from: FROM, kind: "regular", ended: false, yearUnits: BigInt(0), byMonth: new Map(), typical: BigInt(0), day: 1, lastMonth: null };

function sheet(plans: Plans, saved: Plans[]) {
  const el = componentNamed(
    MoneySheets({ open: { kind: "source", payer }, onClose: () => {}, plans, wallet: "CWALLETD16SOURCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", today: "2026-11-30", rate: null, savePlans: (p) => (saved.push(p), true), toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(0), safeNow: null, safeAfterMove: () => null }),
    "SourceForm",
  )!;
  const props = { ...el.props } as { plans: Plans };
  return { props, render: mount(el.type as (p: unknown) => unknown, props) };
}
const press = (tree: unknown, label: string) => {
  // text() also reads the type="button" prop, so the label is what follows it.
  const b = find(tree, (e: El) => e.type === "button" && text(e) === `button${label}`);
  if (!b) throw new Error(`no "${label}" button`);
  (b.props.onClick as () => void)();
};

describe("adversary d16: the source sheet does not put its stale kind over another tab's choice", () => {
  it("control: nothing changed meanwhile, so Mark as ended saves Regular and ended", () => {
    const saved: Plans[] = [];
    const s = sheet({ ...EMPTY_PLANS, sources: { [FROM]: { kind: "regular" } } }, saved);
    press(s.render(), "Mark as ended");
    expect(saved).toHaveLength(1);
    expect(saved[0]!.sources[FROM]).toEqual({ kind: "regular", ended: true });
  });

  it("another tab made the payer a Project while the sheet was open: Mark as ended does not turn it back into Regular", () => {
    const saved: Plans[] = [];
    const s = sheet({ ...EMPTY_PLANS, sources: { [FROM]: { kind: "regular" } } }, saved);
    s.render();
    s.props.plans = { ...EMPTY_PLANS, sources: { [FROM]: { kind: "project" } } }; // the storage event's new plans
    press(s.render(), "Mark as ended");
    // Either it refuses (nothing saved) or it keeps the other tab's kind; it must not save Regular over Project.
    for (const p of saved) expect(p.sources[FROM]?.kind).toBe("project");
  });
});

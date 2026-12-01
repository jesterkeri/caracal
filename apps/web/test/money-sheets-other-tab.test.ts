// Sheets opened on a bill or subscription that another tab then deletes refuse to save, rather than adding it back as
// new (decisions row "Adversary d6", a suspicion fixed with this test). The Move sheet asks security questions that are
// set even when this browser keeps no goal (plans cleared): they guard the Goal pot.
// Real: BillForm, SubForm and MoveForm (through MoneySheets and the d1 harness). Faked: React's useState (slot list),
// the browser store (in memory), window.location.assign.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { MoneySheets } from "../src/app/money/sheets";
import { EMPTY_PLANS, type Plans } from "../src/lib/money/plans";
import { QLIST, makeQuestion, writeQuestions } from "../src/lib/money/questions";
import { componentNamed, find, mount, submit, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETSHEETSOTHERTABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const assigned: string[] = [];
const withItems: Plans = {
  ...EMPTY_PLANS,
  bills: [{ id: "b1", name: "Rent", kobo: BigInt(5_000_000), every: "month", due: "2026-12-01" }],
  subs: [{ id: "s1", name: "Figma", cur: "usd", amount: BigInt(120_000_000), every: "month", renew: "2026-12-05" }],
};

beforeEach(() => {
  store.m.clear();
  assigned.length = 0;
  (globalThis as unknown as { window: unknown }).window = { location: { assign: (u: string) => assigned.push(u) } };
});

function sheet(open: Parameters<typeof MoneySheets>[0]["open"], plans: Plans, saved: Plans[]) {
  const el = componentNamed(
    MoneySheets({ open, onClose: () => {}, plans, wallet: WALLET, today: "2026-11-29", rate: { rate: "1500.00", day: "2026-11-29" }, savePlans: (p) => (saved.push(p), true), toast: () => {}, goalThisMonthUnits: BigInt(0), goalPotUnits: BigInt(1_000_000_000), safeNow: null, safeAfterMove: () => null }),
    open?.kind === "bill" ? "BillForm" : open?.kind === "sub" ? "SubForm" : "MoveForm",
  )!;
  const props = { ...el.props } as { plans: Plans };
  return { props, render: mount(el.type as (p: unknown) => unknown, props) };
}

describe("sheets and other tabs", () => {
  for (const kind of ["bill", "sub"] as const) {
    it(`a ${kind} deleted in another tab while its sheet is open is not added back by Save`, () => {
      const saved: Plans[] = [];
      const s = sheet({ kind, id: kind === "bill" ? "b1" : "s1" }, withItems, saved);
      s.render();
      s.props.plans = EMPTY_PLANS; // the storage event's new plans
      (find(s.render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit());
      expect(saved).toEqual([]);
      expect(text(s.render())).toContain("changed or deleted in another tab");
    });
  }

  it("control: the bill still there saves", () => {
    const saved: Plans[] = [];
    const s = sheet({ kind: "bill", id: "b1" }, withItems, saved);
    (find(s.render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit());
    expect(saved).toHaveLength(1);
  });

  it("security questions set are asked on Move even when no goal is kept in this browser", async () => {
    writeQuestions(store, WALLET, [await makeQuestion(QLIST[0]!, "st mary"), await makeQuestion(QLIST[1]!, "kano")]);
    const s = sheet({ kind: "move" }, EMPTY_PLANS, []);
    (find(s.render(), (e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)(submit());
    expect(assigned).toEqual([]);
    expect(text(s.render())).toContain("Check answers");
  });
});

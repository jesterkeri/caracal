// Codex release R4 (REVISE at ceab309).
// #1: a record that cannot be read is not proof that older answers are gone: after a refused write and a refused removal,
//     an unreadable record may read again later, so the newer answers are reported as not kept (no estimate from them).
// #2: counting a payment differently changes the tax at once: the estimate kept for Money stops counting the moment a
//     classification changes, whatever happens next (leaving the page, or a re-estimate that fails); and a removal that
//     does not go through is refused with a reason, never left to keep Safe to spend on the older classification.
import { afterEach, describe, expect, it } from "vitest";
import { readTaxAnswers, writeTaxAnswers } from "../src/lib/tax/answers";
import { forgetTaxSeen } from "../src/lib/money/plans";
import { WALLET } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage, walk } from "./adversary-t2-page-harness";

afterEach(cleanUp);

const OLD = { scope: "all" as const, elsewhere: "", rent: "600000" };

describe("Codex release R4 #1: an unreadable record after refused writes", () => {
  it("is not taken as gone, and reads back later as the older answers", () => {
    const m = new Map<string, string>();
    let broken = false;
    const store = {
      getItem: (k: string) => {
        if (broken) throw new Error("read refused");
        return m.get(k) ?? null;
      },
      setItem: (k: string, v: string) => {
        if (broken) throw new Error("write refused");
        m.set(k, v);
      },
      removeItem: (k: string) => {
        if (broken) throw new Error("remove refused");
        m.delete(k);
      },
    };
    expect(writeTaxAnswers(store, "W", 2026, OLD)).toBe(true);
    broken = true;
    expect(writeTaxAnswers(store, "W", 2026, { scope: "all", elsewhere: "", rent: "0" })).toBe(false);
    broken = false;
    expect(readTaxAnswers(store, "W", 2026)).toEqual(OLD);
  });

  it("control: reads that throw while the removal goes through count as gone (adversary zi1)", () => {
    const m = new Map<string, string>([["caracal.taxAnswers.W", JSON.stringify({ taxYear: 2026, ...OLD })]]);
    const store = { getItem: () => { throw new Error("read refused"); }, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    expect(writeTaxAnswers(store, "W", 2026, { scope: "all", elsewhere: "", rent: "0" })).toBe(true);
  });
});

describe("Codex release R4 #2: Money's kept estimate when a payment is counted differently", () => {
  it("forgetTaxSeen: a refused removal with an unreadable record is not gone; a removal that goes through is", () => {
    expect(forgetTaxSeen({ getItem: () => { throw new Error("r"); }, setItem: () => {}, removeItem: () => { throw new Error("x"); } }, "W")).toBe(false);
    const m = new Map<string, string>([["caracal-tax-seen-v1:W", "{}"]]);
    expect(forgetTaxSeen({ getItem: (k: string) => m.get(k) ?? null, setItem: () => {}, removeItem: (k: string) => void m.delete(k) }, "W")).toBe(true);
  });

  it("changing a payment's answer removes the estimate kept for Money at once, before any re-estimate", async () => {
    const SEEN = `caracal-tax-seen-v1:${WALLET}`;
    const payment = { id: "p1", date: "2026-11-25", occurredAt: "2026-11-25T10:00:00Z", amount: "100", asset: "USDC", from: "GABC", invoiceRef: null };
    const { render, settle } = await mountTaxPage(async () => Response.json({ status: "refused", reasons: ["Say whether this payment is income."], payments: [payment], disclaimer: "x" }), {
      [SEEN]: JSON.stringify({ totalKobo: "7083722", asOf: "2026-11-30T10:00:00Z", taxYear: 2026 }),
    });
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    (walk(render(), (e) => e.type === "input" && e.props.type === "radio")[0]!.props.onChange as () => void)();
    void (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    await settle();
    // The person's first estimate was refused for the payment's answer; Money's earlier estimate is still kept.
    ls.setItem(SEEN, JSON.stringify({ totalKobo: "7083722", asOf: "2026-11-30T10:00:00Z", taxYear: 2026 }));
    const radio = walk(render(), (e) => e.type === "input" && e.props.name === "pay-p1")[0];
    expect(radio, "the payment's question").toBeTruthy();
    (radio!.props.onChange as () => void)();
    expect(ls.getItem(SEEN)).toBeNull();
  });
});
